import type {
  GraphQLInfo,
  PayloadRequest,
  ReferenceSourceAddress,
  ReferenceTarget,
  SanitizedConfig,
} from 'payload'

import {
  GraphQLBoolean,
  GraphQLEnumType,
  GraphQLInputObjectType,
  GraphQLInt,
  GraphQLList,
  GraphQLNonNull,
  GraphQLObjectType,
  GraphQLString,
} from 'graphql'
import { NotFound } from 'payload'

import type { Context } from '../resolvers/types.js'

import { GraphQLJSON } from '../packages/graphql-type-json/index.js'

const sourceKind = new GraphQLEnumType({
  name: 'ReferenceSourceKind',
  values: { collection: {}, global: {} },
})
const status = new GraphQLEnumType({
  name: 'ReferenceSourceStatus',
  values: { draft: {}, published: {} },
})
const sourceFields = {
  id: { type: GraphQLJSON },
  type: { type: new GraphQLNonNull(sourceKind) },
  collection: { type: GraphQLString },
  global: { type: GraphQLString },
}
const sourceInput = new GraphQLInputObjectType({
  name: 'ReferenceSourceInput',
  fields: sourceFields,
})
const sourceType = new GraphQLObjectType({ name: 'ReferenceSourceAddress', fields: sourceFields })
const targetFields = {
  id: { type: new GraphQLNonNull(GraphQLJSON) },
  collection: { type: new GraphQLNonNull(GraphQLString) },
}
const targetInput = new GraphQLInputObjectType({
  name: 'ReferenceTargetInput',
  fields: targetFields,
})
const selectionInput = new GraphQLInputObjectType({
  name: 'ReferenceSelectionInput',
  fields: {
    locale: { type: GraphQLString },
    occurrenceKeys: { type: new GraphQLList(new GraphQLNonNull(GraphQLString)) },
    source: { type: new GraphQLNonNull(sourceInput) },
    status: { type: new GraphQLNonNull(status) },
  },
})
const sourceGroup = new GraphQLObjectType({
  name: 'ReferenceGroup',
  fields: {
    displayValue: { type: GraphQLString },
    locales: {
      type: new GraphQLList(
        new GraphQLObjectType({
          name: 'ReferenceSourceLocale',
          fields: {
            code: { type: GraphQLString },
            count: { type: GraphQLInt },
            localizedCount: { type: GraphQLInt },
          },
        }),
      ),
    },
    occurrenceCount: { type: GraphQLInt },
    source: { type: sourceType },
    tenants: {
      type: new GraphQLList(
        new GraphQLObjectType({
          name: 'ReferenceTenant',
          fields: { id: { type: GraphQLJSON }, label: { type: GraphQLString } },
        }),
      ),
    },
  },
})
const occurrence = new GraphQLObjectType({
  name: 'ReferenceOccurrence',
  fields: {
    fieldLabels: { type: new GraphQLList(GraphQLString) },
    locale: { type: GraphQLString },
    locator: { type: GraphQLJSON },
    occurrenceKey: { type: GraphQLString },
    schemaPath: { type: GraphQLString },
    statuses: { type: new GraphQLList(status) },
  },
})
const replacementSource = new GraphQLObjectType({
  name: 'ReferenceReplacement',
  fields: {
    count: { type: GraphQLInt },
    locale: { type: GraphQLString },
    message: { type: GraphQLString },
    source: { type: sourceType },
    sourceStatus: { type: status },
    status: { type: GraphQLString },
  },
})
const replacementResult = new GraphQLObjectType({
  name: 'ReferenceReplacementResult',
  fields: {
    count: { type: GraphQLInt },
    dryRun: { type: GraphQLBoolean },
    results: { type: new GraphQLList(replacementSource) },
  },
})

function pageType({
  name,
  docType,
  includeIndexComplete,
}: {
  docType: GraphQLObjectType
  includeIndexComplete?: boolean
  name: string
}) {
  return new GraphQLObjectType({
    name,
    fields: {
      docs: { type: new GraphQLNonNull(new GraphQLList(new GraphQLNonNull(docType))) },
      hasNextPage: { type: GraphQLBoolean },
      hasPrevPage: { type: GraphQLBoolean },
      ...(includeIndexComplete ? { indexComplete: { type: GraphQLBoolean } } : {}),
      limit: { type: GraphQLInt },
      nextPage: { type: GraphQLInt },
      page: { type: GraphQLInt },
      pagingCounter: { type: GraphQLInt },
      prevPage: { type: GraphQLInt },
      totalDocs: { type: GraphQLInt },
      totalOccurrences: { type: GraphQLInt },
      totalPages: { type: GraphQLInt },
    },
  })
}

export function initReferenceOperations({
  config,
  graphqlResult,
}: {
  config: SanitizedConfig
  graphqlResult: GraphQLInfo
}) {
  const readableTargets = new Set(
    config.collections
      .filter(
        ({ graphQL, references }) => references && graphQL !== false && !graphQL?.disableQueries,
      )
      .map(({ slug }) => slug),
  )
  if (!readableTargets.size) {
    return
  }

  function requireTarget({ req, target }: { req: PayloadRequest; target: ReferenceTarget }) {
    if (
      !readableTargets.has(target.collection) ||
      !['number', 'string'].includes(typeof target.id)
    ) {
      throw new NotFound(req.t)
    }
  }

  const readArgs = {
    ...targetFields,
    limit: { type: GraphQLInt },
    locale: { type: GraphQLString },
    page: { type: GraphQLInt },
    sourceCollection: { type: GraphQLString },
    status: { type: status },
  }
  type ReadArgs = Parameters<PayloadRequest['payload']['findReferences']>[0]
  graphqlResult.Query.fields.references = {
    type: pageType({
      name: 'ReferenceGroupPage',
      docType: sourceGroup,
      includeIndexComplete: true,
    }),
    args: { ...readArgs, includeLocaleSummary: { type: GraphQLBoolean } },
    resolve: (_: unknown, args: ReadArgs, { req }: Context) => {
      requireTarget({ req, target: args })
      return req.payload.findReferences({ ...args, overrideAccess: false, req })
    },
  }
  graphqlResult.Query.fields.referenceOccurrences = {
    type: pageType({ name: 'ReferenceOccurrencePage', docType: occurrence }),
    args: { ...readArgs, source: { type: new GraphQLNonNull(sourceInput) } },
    resolve: (
      _: unknown,
      args: { source: ReferenceSourceAddress } & ReadArgs,
      { req }: Context,
    ) => {
      requireTarget({ req, target: args })
      return req.payload.findReferenceOccurrences({ ...args, overrideAccess: false, req })
    },
  }
  graphqlResult.Mutation.fields.replaceReferences = {
    type: replacementResult,
    args: {
      dryRun: { type: GraphQLBoolean, defaultValue: true },
      from: { type: new GraphQLNonNull(targetInput) },
      selections: { type: new GraphQLNonNull(new GraphQLList(new GraphQLNonNull(selectionInput))) },
      to: { type: new GraphQLNonNull(targetInput) },
    },
    resolve: (
      _: unknown,
      args: Parameters<PayloadRequest['payload']['replaceReferences']>[0],
      { req }: Context,
    ) => {
      requireTarget({ req, target: args.from })
      const destination = req.payload.collections[args.to.collection]?.config
      if (!destination || destination.graphQL === false || destination.graphQL?.disableQueries) {
        throw new NotFound(req.t)
      }
      for (const { source } of args.selections) {
        const entity =
          source.type === 'collection'
            ? req.payload.collections[source.collection]?.config
            : config.globals.find(({ slug }) => slug === source.global)
        if (
          !entity ||
          entity.graphQL === false ||
          entity.graphQL?.disableQueries ||
          entity.graphQL?.disableMutations
        ) {
          throw new NotFound(req.t)
        }
      }
      return req.payload.replaceReferences({ ...args, overrideAccess: false, req })
    },
  }
}
