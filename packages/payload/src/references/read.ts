import { createHmac } from 'node:crypto'

import type { PaginatedDocs } from '../database/types.js'
import type { Block } from '../fields/config/types.js'
import type { CollectionSlug, GlobalSlug, Payload, TypedLocale, User } from '../index.js'
import type { JsonObject, PayloadRequest, Where } from '../types/index.js'
import type {
  ReferenceID,
  ReferenceLocator,
  ReferenceOccurrence,
  ReferenceRow,
  ReferenceSource,
} from './types.js'

import { APIError, NotFound } from '../errors/index.js'
import { createPayloadRequest } from '../utilities/createPayloadRequest.js'
import { getTranslatedLabel } from '../utilities/getTranslatedLabel.js'
import { hasDraftsEnabled } from '../utilities/getVersionsConfig.js'
import { isolateObjectProperty } from '../utilities/isolateObjectProperty.js'
import { resolveValidationLocales } from '../utilities/resolveValidationLocales.js'
import { referencesCollectionSlug } from './collection.js'
import { referenceSourceKey, referenceTargetKey } from './keys.js'
import { isReferenceIndexComplete } from './reindex.js'
import { iterateReferences } from './scan.js'

export type ReferenceSourceAddress =
  | { collection: CollectionSlug; id: ReferenceID; type: 'collection' }
  | { global: GlobalSlug; type: 'global' }
export type ReferenceTarget = { collection: CollectionSlug; id: ReferenceID }
export type ReferenceAccessOptions = {
  locale?: TypedLocale
  overrideAccess?: boolean
  req?: Partial<PayloadRequest>
  user?: null | User
}
export type FindReferencesOptions = {
  /** Include all visible source locales and their counts in a single group per source. */
  includeLocaleSummary?: boolean
  limit?: number
  page?: number
  sourceCollection?: CollectionSlug
  status?: ReferenceRow['sourceStatus']
} & ReferenceAccessOptions &
  ReferenceTarget
export type FindReferenceOccurrencesOptions = {
  source: ReferenceSourceAddress
} & FindReferencesOptions

type SourceLocale = { code: string; count: number; localizedCount: number }

type SourceGroup = {
  displayValue: string
  locales?: SourceLocale[]
  occurrenceCount: number
  source: ReferenceSourceAddress
  tenants?: { id: ReferenceID; label: string }[]
}
type GroupWithTenantIDs = {
  group: SourceGroup
  tenantCollection?: CollectionSlug
  tenantIDs?: Set<ReferenceID>
}

type VisibleOccurrence = {
  fieldLabels?: string[]
  statuses: ReferenceRow['sourceStatus'][]
} & Pick<ReferenceRow, 'locale' | 'locator' | 'occurrenceKey' | 'schemaPath' | 'sourceStatus'>

export function getReferenceRequest(payload: Payload, options: ReferenceAccessOptions) {
  return createPayloadRequest({
    locale: options.locale ?? undefined,
    payload,
    req:
      options.req &&
      isolateObjectProperty(options.req, [
        'locale',
        'fallbackLocale',
        'user',
        'query',
        'transactionID',
      ]),
    user: options.user,
  })
}

export function keyForSource(source: ReferenceSourceAddress) {
  return referenceSourceKey(
    source.type === 'global'
      ? { sourceSlug: source.global, sourceType: 'global' }
      : { sourceID: source.id, sourceSlug: source.collection, sourceType: 'collection' },
  )
}

export async function readReferenceTarget({
  overrideAccess,
  req,
  target,
  trackingRequired = true,
}: {
  overrideAccess: boolean
  req: PayloadRequest
  target: ReferenceTarget
  trackingRequired?: boolean
}) {
  const config = req.payload.collections[target?.collection]?.config
  if (!config || (trackingRequired && !config.references)) {
    throw new NotFound(req.t)
  }
  const options = {
    id: target.id,
    collection: target.collection,
    depth: 0,
    overrideAccess,
    req,
    select: { id: true as const },
    trash: true,
  }
  const doc =
    (await req.payload.findByID({ ...options, disableErrors: true })) ??
    (await req.payload.findByID({ ...options, draft: true }))
  return { id: doc.id, collection: target.collection }
}

export async function readReferenceSource({
  locale,
  overrideAccess,
  req,
  source,
  status,
}: {
  locale?: string
  overrideAccess: boolean
  req: PayloadRequest
  source: ReferenceSourceAddress
  status: ReferenceRow['sourceStatus']
}): Promise<JsonObject | null> {
  const config = getSourceConfig({ req, source })
  if (
    !config ||
    (req.payloadAPI === 'GraphQL' && (config.graphQL === false || config.graphQL?.disableQueries))
  ) {
    return null
  }
  const options = {
    depth: 0,
    disableErrors: true,
    draft: status === 'draft',
    fallbackLocale: false as const,
    locale: locale as TypedLocale | undefined,
    overrideAccess,
    req: isolateObjectProperty(req, ['locale', 'fallbackLocale']),
  }
  const doc =
    source.type === 'global'
      ? await req.payload.findGlobal({ ...options, slug: source.global })
      : await req.payload.findByID({
          ...options,
          id: source.id,
          collection: source.collection,
          joins: false,
        })
  if (!doc || doc.deletedAt || (doc._status && doc._status !== status)) {
    return null
  }
  return doc
}

export type AnchorIndexes = WeakMap<JsonObject[], Map<ReferenceID, number>>

export function hasUnanchoredIndex(locator: ReferenceLocator) {
  return locator.path.some(
    (part, index) =>
      typeof part === 'number' && !locator.anchors.some((anchor) => anchor.index === index),
  )
}

/** A source-state stamp prevents a shifted index from authorizing a different occurrence. */
export function sourceStateStamp({
  req,
  source,
  status,
  stored,
}: {
  req: PayloadRequest
  source: ReferenceSourceAddress
  status: ReferenceRow['sourceStatus']
  stored: JsonObject
}) {
  return createHmac('sha256', req.payload.secret)
    .update(JSON.stringify(['reference-selection-v1', keyForSource(source), status, stored]))
    .digest('base64url')
}

/** Resolve a stored locator against raw data or a normal single-locale read. */
export function resolveReference({
  anchorIndexes,
  doc,
  locator,
  stored = false,
  target,
}: {
  anchorIndexes: AnchorIndexes
  doc: JsonObject
  locator: ReferenceLocator
  stored?: boolean
  target: ReferenceTarget
}): { key: number | string; parent: JsonObject } | undefined {
  let current = doc
  const lastIndex = locator.path.length - 1
  const valueIndex = !stored && locator.localeIndex === lastIndex ? lastIndex - 1 : lastIndex
  for (const [index, segment] of locator.path.entries()) {
    if (!stored && index === locator.localeIndex) {
      continue
    }
    if (!current || typeof current !== 'object') {
      return
    }
    let key = segment
    const anchor = locator.anchors.find((anchor) => anchor.index === index)
    if (anchor) {
      if (!Array.isArray(current)) {
        return
      }
      let positions = anchorIndexes.get(current)
      if (!positions) {
        positions = new Map()
        current.forEach((row, position) => {
          const id = row?.id ?? row?.fields?.id
          if (id != null) {
            positions!.set(id, positions!.has(id) ? -1 : position)
          }
        })
        anchorIndexes.set(current, positions)
      }
      const position = positions.get(anchor.id)
      if (position === undefined || position < 0) {
        return
      }
      key = position
    }
    if (!Object.hasOwn(current, key)) {
      return
    }
    const parent: JsonObject = current
    const value = parent[key]
    if (index === valueIndex) {
      if (
        (value?.id ?? value) === target.id &&
        (!locator.polymorphic || parent.relationTo === target.collection)
      ) {
        return { key, parent }
      }
      return
    }
    current = value
  }
}

function pageCollector<T>({ limit = 10, page = 1 }: { limit?: number; page?: number }) {
  if (!Number.isSafeInteger(page) || page < 1 || !Number.isSafeInteger(limit) || limit < 1) {
    throw new APIError('Reference page and limit must be positive integers.', 400)
  }
  limit = Math.min(limit, 100)
  const start = (page - 1) * limit
  const docs: T[] = []
  let totalDocs = 0
  return {
    add(doc: T) {
      if (totalDocs >= start && docs.length < limit) {
        docs.push(doc)
      }
      totalDocs++
    },
    finish(): PaginatedDocs<T> {
      const totalPages = Math.ceil(totalDocs / limit)
      return {
        docs,
        hasNextPage: page < totalPages,
        hasPrevPage: page > 1,
        limit,
        nextPage: page < totalPages ? page + 1 : null,
        page,
        pagingCounter: start + 1,
        prevPage: page > 1 ? page - 1 : null,
        totalDocs,
        totalPages,
      }
    },
  }
}

export function getSourceConfig({
  req,
  source,
}: {
  req: PayloadRequest
  source: ReferenceSourceAddress
}) {
  return source.type === 'collection'
    ? req.payload.collections[source.collection]?.config
    : req.payload.globals.config.find(({ slug }) => slug === source.global)
}

export async function readStoredState({
  req,
  source,
  status,
}: {
  req: PayloadRequest
  source: ReferenceSourceAddress
  status: ReferenceRow['sourceStatus']
}): Promise<JsonObject | undefined> {
  if (status === 'published') {
    const stored =
      source.type === 'collection'
        ? await req.payload.db.findOne({
            collection: source.collection,
            req,
            where: { id: { equals: source.id } },
          })
        : await req.payload.db.findGlobal({ slug: source.global, req })
    return stored ?? undefined
  }
  const config = getSourceConfig({ req, source })
  if (!config || !hasDraftsEnabled(config)) {
    return
  }
  const latest =
    source.type === 'collection'
      ? await req.payload.db.findVersions<JsonObject>({
          collection: source.collection,
          limit: 1,
          pagination: false,
          req,
          where: { and: [{ latest: { equals: true } }, { parent: { equals: source.id } }] },
        })
      : await req.payload.db.findGlobalVersions<JsonObject>({
          global: source.global,
          limit: 1,
          pagination: false,
          req,
          where: { latest: { equals: true } },
        })
  return latest.docs[0]?.version
}

function addressOf(row: ReferenceSource): ReferenceSourceAddress {
  return row.sourceType === 'global'
    ? { type: 'global', global: row.sourceSlug as GlobalSlug }
    : { id: row.sourceID!, type: 'collection', collection: row.sourceSlug as CollectionSlug }
}

/** Fetch one address per source. A large gallery has a single address regardless of its length. */
async function* referenceSources({ req, where }: { req: PayloadRequest; where: Where }) {
  for (let page = 1; ; page++) {
    const keys = await req.payload.db.findDistinct({
      collection: referencesCollectionSlug,
      field: 'sourceKey',
      limit: 100,
      page,
      req,
      sort: 'sourceKey',
      where,
    })
    if (!keys.values.length) {
      return
    }
    const records = await req.payload.db.find<{ edgeKey: string; sourceAddress?: ReferenceSource }>(
      {
        collection: referencesCollectionSlug,
        limit: keys.values.length,
        pagination: false,
        req,
        select: { edgeKey: true, sourceAddress: true },
        where: { edgeKey: { in: keys.values.map(({ sourceKey }) => 'source-' + sourceKey) } },
      },
    )
    const addresses = new Map(
      records.docs.map(({ edgeKey, sourceAddress }) => [edgeKey, sourceAddress]),
    )
    for (const { sourceKey } of keys.values) {
      const row =
        addresses.get('source-' + sourceKey) ??
        (await req.payload.db.findOne<ReferenceRow>({
          collection: referencesCollectionSlug,
          req,
          select: { sourceID: true, sourceSlug: true, sourceType: true },
          where: { and: [where, { sourceKey: { equals: sourceKey } }] },
        }))
      if (row) {
        yield addressOf(row)
      }
    }
    if (!keys.hasNextPage) {
      return
    }
  }
}

async function prepareRead(
  payload: Payload,
  options: FindReferencesOptions,
  onlySource?: ReferenceSourceAddress,
) {
  const overrideAccess = options.overrideAccess ?? false
  const req = await getReferenceRequest(payload, options)
  const target = await readReferenceTarget({ overrideAccess, req, target: options })
  const predicates: Where[] = [{ targetKey: { equals: referenceTargetKey(target) } }]
  if (options.status) {
    predicates.push({ sourceStatus: { equals: options.status } })
  }
  if (options.sourceCollection) {
    predicates.push(
      { sourceType: { equals: 'collection' } },
      { sourceSlug: { equals: options.sourceCollection } },
    )
  }
  if (onlySource) {
    predicates.push({ sourceKey: { equals: keyForSource(onlySource) } })
  }
  const locales = payload.config.localization
    ? await resolveValidationLocales({ locale: req.locale ?? 'all', req })
    : [undefined]
  return { locales, overrideAccess, req, target, where: { and: predicates } }
}

type ReadContext = Awaited<ReturnType<typeof prepareRead>>

function stateMatches({
  doc,
  locale,
  status,
}: {
  doc: JsonObject
  locale?: null | string
  status: ReferenceRow['sourceStatus']
}) {
  const value = doc._status
  return (
    !doc.deletedAt &&
    (typeof value === 'object' && value ? value[locale!] : (value ?? 'published')) === status
  )
}

async function readState(
  context: ReadContext,
  source: ReferenceSourceAddress,
  status: ReferenceRow['sourceStatus'],
) {
  const { locales, overrideAccess, req, target } = context
  const stored = await readStoredState({ req, source, status })
  if (!stored || !locales.some((locale) => stateMatches({ doc: stored, locale, status }))) {
    return
  }
  const allowedLocales = new Set<null | string | undefined>(locales)
  const visible = new Map<null | string | undefined, JsonObject | null>()
  const anchorIndexes: AnchorIndexes = new WeakMap()
  return {
    async *matches(row: ReferenceOccurrence) {
      if (
        row.targetID !== target.id ||
        (row.locale && !allowedLocales.has(row.locale)) ||
        !resolveReference({
          anchorIndexes,
          doc: stored,
          locator: row.locator,
          stored: true,
          target,
        })
      ) {
        return
      }
      for (const locale of row.locale ? [row.locale] : locales) {
        if (!stateMatches({ doc: stored, locale, status })) {
          continue
        }
        if (!visible.has(locale)) {
          visible.set(
            locale,
            await readReferenceSource({
              locale: locale ?? undefined,
              overrideAccess,
              req,
              source,
              status,
            }),
          )
        }
        const doc = visible.get(locale)
        if (doc && resolveReference({ anchorIndexes, doc, locator: row.locator, target })) {
          yield { doc, locale }
        }
      }
    },
    stored,
  }
}

function sourceLabel({
  doc,
  req,
  source,
}: {
  doc: JsonObject
  req: PayloadRequest
  source: ReferenceSourceAddress
}) {
  if (source.type === 'global') {
    return (
      getTranslatedLabel(
        req.payload.globals.config.find(({ slug }) => slug === source.global)?.label,
        req.i18n,
      ) ?? source.global
    )
  }
  const title = doc[req.payload.collections[source.collection]!.config.admin.useAsTitle || 'id']
  return typeof title === 'string' || typeof title === 'number' ? String(title) : String(source.id)
}

async function addTenantLabels({
  context,
  groups,
}: {
  context: ReadContext
  groups: GroupWithTenantIDs[]
}) {
  const { overrideAccess, req } = context
  const byCollection = new Map<CollectionSlug, GroupWithTenantIDs[]>()
  for (const row of groups) {
    if (row.tenantCollection && row.tenantIDs?.size) {
      const rows = byCollection.get(row.tenantCollection)
      if (rows) {
        rows.push(row)
      } else {
        byCollection.set(row.tenantCollection, [row])
      }
    }
  }
  // Look up only tenants on this page, applying the same access policy as the source reads.
  for (const [collection, rows] of byCollection) {
    const config = req.payload.collections[collection]?.config
    if (
      !config ||
      (req.payloadAPI === 'GraphQL' && (config.graphQL === false || config.graphQL?.disableQueries))
    ) {
      continue
    }
    const ids = [...new Set(rows.flatMap(({ tenantIDs }) => [...(tenantIDs ?? [])]))]
    const { docs } = await req.payload.find({
      collection,
      depth: 0,
      disableErrors: true,
      limit: ids.length,
      overrideAccess,
      req,
      select: { [config.admin.useAsTitle || 'id']: true },
      where: { id: { in: ids } },
    })
    const labels = new Map(
      docs.map((doc) => [
        doc.id,
        sourceLabel({ doc, req, source: { id: doc.id, type: 'collection', collection } }),
      ]),
    )
    for (const { group, tenantIDs } of rows) {
      group.tenants = []
      for (const id of tenantIDs ?? []) {
        const label = labels.get(id)
        if (label !== undefined) {
          group.tenants.push({ id, label })
        }
      }
    }
  }
}

/** A locale offered by the selector must allow reading the target as well as the source. */
async function getReadableTargetLocales({ context }: { context: ReadContext }) {
  const { overrideAccess, req, target } = context
  const available = await resolveValidationLocales({ locale: 'all', req })
  if (overrideAccess) {
    return available
  }
  const readable: TypedLocale[] = []
  for (const locale of available) {
    if (locale !== req.locale) {
      const localeReq = await getReferenceRequest(req.payload, { locale, req })
      try {
        await readReferenceTarget({ overrideAccess, req: localeReq, target })
      } catch (error) {
        if (error instanceof APIError && (error.status === 403 || error.status === 404)) {
          continue
        }
        throw error
      }
    }
    readable.push(locale)
  }
  return readable
}

export async function findReferences(payload: Payload, options: FindReferencesOptions) {
  const page = pageCollector<GroupWithTenantIDs>(options)
  const context = await prepareRead(payload, options)
  const { req, target, where } = context
  const includeLocales = Boolean(options.includeLocaleSummary && payload.config.localization)
  if (includeLocales) {
    context.locales = await getReadableTargetLocales({ context })
  }
  const targets = new Set([target.collection])
  let totalOccurrences = 0
  for await (const source of referenceSources({ req, where })) {
    const entity = getSourceConfig({ req, source })
    if (
      !entity ||
      (req.payloadAPI === 'GraphQL' && (entity.graphQL === false || entity.graphQL?.disableQueries))
    ) {
      continue
    }
    const published = options.status !== 'draft' && (await readState(context, source, 'published'))
    const draft =
      options.status !== 'published' &&
      hasDraftsEnabled(entity) &&
      (await readState(context, source, 'draft'))
    // Only independent states can duplicate a location. The group retains keys, never the locators.
    const sharedKeys = published && draft ? new Set<string>() : undefined
    const localeCounts = new Map<string, { publishedKeys?: Set<string> } & SourceLocale>()
    if (includeLocales) {
      for (const code of context.locales) {
        if (code) {
          localeCounts.set(code, {
            code,
            count: 0,
            localizedCount: 0,
            publishedKeys: sharedKeys ? new Set() : undefined,
          })
        }
      }
    }
    const tenantConfig:
      | { tenantFieldName: string; tenantsCollectionSlug: CollectionSlug }
      | undefined =
      source.type === 'collection' ? entity.custom?.['@payloadcms/plugin-multi-tenant'] : undefined
    const tenantIDs = tenantConfig ? new Set<ReferenceID>() : undefined
    let occurrenceCount = 0
    let displayValue
    for (const state of [published, draft]) {
      if (!state) {
        continue
      }
      const seenDocuments = tenantConfig ? new WeakSet<JsonObject>() : undefined
      for (const row of iterateReferences({
        data: state.stored,
        fields: entity.fields,
        req,
        targets,
      })) {
        const alreadyCounted = sharedKeys?.has(row.occurrenceKey)
        if (alreadyCounted && !includeLocales) {
          continue
        }
        let matched = false
        for await (const { doc, locale } of state.matches(row)) {
          matched = true
          const counts = includeLocales && locale && localeCounts.get(locale)
          if (counts && !counts.publishedKeys?.has(row.occurrenceKey)) {
            counts.count++
            if (row.locale) {
              counts.localizedCount++
            }
            if (state === published) {
              counts.publishedKeys?.add(row.occurrenceKey)
            }
          }
          displayValue ??= sourceLabel({ doc, req, source })
          if (tenantConfig && tenantIDs && seenDocuments && !seenDocuments.has(doc)) {
            seenDocuments.add(doc)
            const value = doc[tenantConfig.tenantFieldName]
            for (const id of Array.isArray(value) ? value : [value]) {
              if (typeof id === 'number' || typeof id === 'string') {
                tenantIDs.add(id)
              }
            }
          }
          if (!includeLocales) {
            break
          }
        }
        if (matched && !alreadyCounted) {
          occurrenceCount++
          if (state === published) {
            sharedKeys?.add(row.occurrenceKey)
          }
        }
      }
    }
    if (displayValue !== undefined) {
      page.add({
        group: {
          displayValue,
          occurrenceCount,
          source,
          ...(includeLocales && {
            locales: [...localeCounts.values()]
              .filter(({ count }) => count > 0)
              .map(({ code, count, localizedCount }) => ({ code, count, localizedCount })),
          }),
        },
        tenantCollection: tenantConfig?.tenantsCollectionSlug,
        tenantIDs,
      })
      totalOccurrences += occurrenceCount
    }
  }
  const result = page.finish()
  await addTenantLabels({ context, groups: result.docs })
  return {
    ...result,
    docs: result.docs.map(({ group }) => group),
    indexComplete: await isReferenceIndexComplete({ req }),
    totalOccurrences,
  }
}

export async function findReferenceOccurrences(
  payload: Payload,
  options: FindReferenceOccurrencesOptions,
) {
  const page = pageCollector<VisibleOccurrence>(options)
  if (!options.source) {
    throw new APIError('Specify a reference source.', 400)
  }
  const context = await prepareRead(payload, options, options.source)
  const states = new Map<ReferenceRow['sourceStatus'], Awaited<ReturnType<typeof readState>>>()
  const visibleStatuses = new Map<string, ReferenceRow['sourceStatus'][]>()
  for (let batch = 1; ; batch++) {
    const rows = await payload.db.find<ReferenceRow>({
      collection: referencesCollectionSlug,
      limit: 100,
      page: batch,
      req: context.req,
      sort: ['occurrenceKey', 'sourceStatus'],
      where: context.where,
    })
    for (const row of rows.docs) {
      if (!states.has(row.sourceStatus)) {
        states.set(row.sourceStatus, await readState(context, options.source, row.sourceStatus))
      }
      const match = await states.get(row.sourceStatus)?.matches(row).next()
      if (!match || match.done) {
        continue
      }
      const statuses = visibleStatuses.get(row.occurrenceKey)
      if (statuses) {
        statuses.push(row.sourceStatus)
      } else {
        visibleStatuses.set(row.occurrenceKey, [row.sourceStatus])
      }
    }
    if (!rows.hasNextPage) {
      break
    }
  }
  // Walk the current form in editor order before paging. Drafts supply the location
  // when both states use it. Published-only uses stay with the same parent field.
  const entity = getSourceConfig({ req: context.req, source: options.source })
  const registeredBlocks: Partial<Record<string, Block>> = payload.blocks
  const targets = new Set([context.target.collection])
  for (const field of entity?.flattenedFields ?? []) {
    if (!visibleStatuses.size) {
      break
    }
    const fieldToScan =
      field.type === 'blocks'
        ? {
            ...field,
            blocks: field.blocks
              .map((block) => (typeof block === 'string' ? registeredBlocks[block] : block))
              .filter((block) => block !== undefined),
          }
        : field
    for (const status of ['draft', 'published'] as const) {
      const state = states.get(status)
      if (!state) {
        continue
      }
      for (const row of iterateReferences({
        data: state.stored,
        fields: [fieldToScan],
        includeFieldLabels: true,
        req: context.req,
        targets,
      })) {
        const statuses = visibleStatuses.get(row.occurrenceKey)
        if (row.targetID !== context.target.id || statuses?.[0] !== status) {
          continue
        }
        page.add({
          fieldLabels: row.fieldLabels,
          locale: row.locale,
          locator: row.locator,
          occurrenceKey: row.occurrenceKey,
          schemaPath: row.schemaPath,
          sourceStatus: status,
          statuses,
        })
        visibleStatuses.delete(row.occurrenceKey)
      }
    }
  }
  const result = page.finish()
  const stamps: Partial<Record<ReferenceRow['sourceStatus'], string>> = {}
  for (const row of result.docs) {
    if (hasUnanchoredIndex(row.locator)) {
      for (const status of row.statuses) {
        stamps[status] ??= sourceStateStamp({
          req: context.req,
          source: options.source,
          status,
          stored: states.get(status)!.stored,
        })
      }
      const published = row.statuses.includes('published') ? stamps.published : ''
      const draft = row.statuses.includes('draft') ? stamps.draft : ''
      row.occurrenceKey = [row.occurrenceKey, published, draft].join('.')
    }
  }
  return { ...result, totalOccurrences: result.totalDocs }
}
