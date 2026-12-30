import type { SanitizedCollectionConfig } from '../../collections/config/types.js'
import type { FlattenedField } from '../../fields/config/types.js'
import type { SanitizedGlobalConfig } from '../../globals/config/types.js'
import type {
  HasManyRelationshipOperator,
  PayloadRequest,
  Where,
  WhereField,
} from '../../types/index.js'
import type { EntityPolicies, PathToQuery } from './types.js'

import { fieldAffectsData } from '../../fields/config/types.js'
import { hasManyRelationshipOperatorSet, SAFE_FIELD_PATH_REGEX } from '../../types/constants.js'
import { getEntityPermissions } from '../../utilities/getEntityPermissions/getEntityPermissions.js'
import { isolateObjectProperty } from '../../utilities/isolateObjectProperty.js'
import { getLocalizedPaths } from '../getLocalizedPaths.js'
import { isNestedRelationshipQuery } from '../isNestedRelationshipQuery.js'
import { constrainNestedRelationshipQuery } from '../nestedRelationshipReadConstraint.js'
import { prefixWherePaths } from '../prefixWherePaths.js'
import { hasReadAccessToQueryPath } from './hasReadAccessToQueryPath.js'
import { validateQueryPaths } from './validateQueryPaths.js'

type Args = {
  collectionConfig?: SanitizedCollectionConfig
  constraint: WhereField
  errors: { path: string }[]
  fields: FlattenedField[]
  globalConfig?: SanitizedGlobalConfig
  operator: string
  overrideAccess: boolean
  parentIsLocalized?: boolean
  path: string
  // TODO: Rename to permissions or entityPermissions in 4.0
  policies: EntityPolicies
  polymorphicJoin?: boolean
  req: PayloadRequest
  showHiddenFields?: boolean
  val: unknown
  versionFields?: FlattenedField[]
}

/**
 * Validate the Payload key / value / operator
 */
export async function validateSearchParam({
  collectionConfig,
  constraint,
  errors,
  fields,
  globalConfig,
  operator,
  overrideAccess,
  parentIsLocalized,
  path: incomingPath,
  policies,
  polymorphicJoin,
  req,
  showHiddenFields,
  val,
  versionFields,
}: Args): Promise<void> {
  // Replace GraphQL nested field double underscore formatting
  let sanitizedPath
  if (incomingPath === '_id') {
    sanitizedPath = 'id'
  } else {
    sanitizedPath = incomingPath.replace(/__/g, '.')
  }
  let paths: PathToQuery[] = []
  const { slug } = (collectionConfig || globalConfig)!

  const blockReferencesPermissions = {}

  if (globalConfig && !policies.globals![slug]) {
    policies.globals![slug] = await getEntityPermissions({
      blockReferencesPermissions,
      entity: globalConfig,
      entityType: 'global',
      fetchData: false,
      operations: ['read'],
      req,
    })
  }

  if (sanitizedPath !== 'id') {
    paths = getLocalizedPaths({
      collectionSlug: collectionConfig?.slug,
      fields,
      globalSlug: globalConfig?.slug,
      incomingPath: sanitizedPath,
      locale: req.locale!,
      overrideAccess,
      parentIsLocalized,
      payload: req.payload,
      showHiddenFields,
    })
  }
  const promises: Promise<void>[] = []

  const relationshipField = paths.length === 1 ? paths[0]?.field : undefined
  const hasNestedWhere = isNestedRelationshipQuery(val)
  const relatedCollectionSlug =
    relationshipField &&
    (relationshipField.type === 'relationship' || relationshipField.type === 'upload') &&
    relationshipField.hasMany &&
    typeof relationshipField.relationTo === 'string'
      ? relationshipField.relationTo
      : undefined
  const isNestedHasManyQuery =
    hasManyRelationshipOperatorSet.has(operator as HasManyRelationshipOperator) &&
    hasNestedWhere &&
    Boolean(relatedCollectionSlug)

  if (operator === 'like' || operator === 'not_like' || operator === 'contains') {
    const isLegitimateNestedContains = operator === 'contains' && isNestedHasManyQuery
    const containsPlainObject =
      hasNestedWhere ||
      (Array.isArray(val) && val.some((entry) => isNestedRelationshipQuery(entry)))

    if (containsPlainObject && !isLegitimateNestedContains) {
      errors.push({ path: incomingPath })
      return
    }
  }

  if (isNestedHasManyQuery && relatedCollectionSlug) {
    const relatedCollectionConfig = req.payload.collections[relatedCollectionSlug]!.config

    // Resolve permissions before starting the nested validation below, so a rejection from it
    // cannot occur while this function is still awaiting and before `Promise.all` observes it.
    if (!overrideAccess) {
      if (!policies.collections![relatedCollectionSlug]) {
        policies.collections![relatedCollectionSlug] = await getEntityPermissions({
          blockReferencesPermissions,
          entity: relatedCollectionConfig,
          entityType: 'collection',
          fetchData: false,
          operations: ['read'],
          req: isolateObjectProperty(req, 'transactionID'),
        })
      }

      const relatedCollectionReadPermission = policies.collections![relatedCollectionSlug].read

      if (!relatedCollectionReadPermission?.permission) {
        errors.push({ path: incomingPath })
        return
      }

      // The nested query runs directly against the related collection, so its read access
      // constraint must be applied to the same related documents the user's query matches.
      // Otherwise the nested query can match documents the user cannot read.
      if (relatedCollectionReadPermission.where) {
        const mutableConstraint = constraint as Record<string, Record<string, unknown>>

        mutableConstraint[incomingPath]![operator] = constrainNestedRelationshipQuery({
          readConstraint: relatedCollectionReadPermission.where,
          where: val as Where,
        })
      }
    }

    // Validate the nested query against the related collection.
    promises.push(
      validateQueryPaths({
        collectionConfig: relatedCollectionConfig,
        errors,
        overrideAccess,
        policies,
        req,
        showHiddenFields,
        where: val,
      }),
    )
  }

  // Sanitize relation.otherRelation.id to relation.otherRelation
  if (paths.at(-1)?.path === 'id') {
    const previousField = paths.at(-2)?.field
    if (
      previousField &&
      (previousField.type === 'relationship' || previousField.type === 'upload') &&
      typeof previousField.relationTo === 'string'
    ) {
      paths.pop()
    }
  }

  promises.push(
    ...paths.map(async ({ collectionSlug, field, invalid, path }, i) => {
      if (invalid) {
        const isUnknownPolymorphicJoinField =
          polymorphicJoin && !field && SAFE_FIELD_PATH_REGEX.test(incomingPath)

        if (!isUnknownPolymorphicJoinField) {
          errors.push({ path })
        }

        return
      }

      // where: { relatedPosts: { equals: 1}} -> { 'relatedPosts.id': { equals: 1}}
      if (field.type === 'join' && path === incomingPath) {
        const mutableConstraint = constraint as Record<string, unknown>

        mutableConstraint[`${path}.id`] = mutableConstraint[path]
        delete mutableConstraint[path]
      }

      if ('virtual' in field && field.virtual) {
        if (field.virtual === true) {
          errors.push({ path })
        }
      }

      if (polymorphicJoin && path === 'relationTo') {
        return
      }

      if (
        (field.type === 'select' || field.type === 'radio') &&
        'options' in field &&
        Array.isArray(field.options) &&
        operator !== 'exists' &&
        operator !== 'like' &&
        operator !== 'not_like' &&
        !(operator === 'contains' && !('hasMany' in field && field.hasMany))
      ) {
        const validValues = new Set<string>()
        for (const opt of field.options) {
          if (typeof opt === 'string' || typeof opt === 'number') {
            validValues.add(String(opt))
          } else if (
            opt &&
            typeof opt === 'object' &&
            'value' in opt &&
            (typeof opt.value === 'string' || typeof opt.value === 'number')
          ) {
            validValues.add(String(opt.value))
          }
        }

        const isValueValid = (v: unknown): boolean => {
          if (v === null) {
            return true
          }
          if (typeof v === 'string' || typeof v === 'number') {
            return validValues.has(String(v))
          }
          return false
        }

        let isInvalid = false
        if (
          ['in', 'not_in', 'all'].includes(operator) ||
          (operator === 'contains' && Array.isArray(val))
        ) {
          const list = Array.isArray(val)
            ? val
            : typeof val === 'string'
              ? val.split(',')
              : [val]
          if (list.some((item) => !isValueValid(item))) {
            isInvalid = true
          }
        } else {
          if (!isValueValid(val)) {
            isInvalid = true
          }
        }

        if (isInvalid) {
          errors.push({ path })
          return
        }
      }

      if (!overrideAccess && fieldAffectsData(field)) {
        if (collectionSlug) {
          if (!policies.collections![collectionSlug]) {
            policies.collections![collectionSlug] = await getEntityPermissions({
              blockReferencesPermissions,
              entity: req.payload.collections[collectionSlug]!.config,
              entityType: 'collection',
              fetchData: false,
              operations: ['read'],
              req: isolateObjectProperty(req, 'transactionID'),
            })
          }

          if (
            ['hash', 'salt'].includes(incomingPath) &&
            collectionConfig!.auth &&
            !collectionConfig!.auth?.disableLocalStrategy
          ) {
            errors.push({ path: incomingPath })
          }

          const relatedCollectionReadPermission = policies.collections![collectionSlug].read
          const previousSegment = paths[i - 1]
          const traversedField = previousSegment?.field
          const isRelationshipHop =
            Boolean(traversedField) &&
            (traversedField!.type === 'relationship' ||
              traversedField!.type === 'upload' ||
              traversedField!.type === 'join')

          if (
            isRelationshipHop &&
            relatedCollectionReadPermission &&
            typeof relatedCollectionReadPermission === 'object' &&
            relatedCollectionReadPermission.where
          ) {
            const relationshipPath = paths
              .slice(0, i)
              .map(({ path: pathToRelationship }) => pathToRelationship)
              .join('.')

            const mutableWhere = constraint as Record<string, unknown>
            const existingAnd = Array.isArray(mutableWhere.and) ? mutableWhere.and : []

            // Has-many relationships and joins can point to many related documents, so the user's
            // filter and the access constraint must be satisfied by the SAME related document.
            // Scoping both into a single `contains` prevents a different, readable document from
            // masking one the user cannot read (a related-document oracle).
            const isHasManyRelationship =
              (traversedField!.type === 'relationship' || traversedField!.type === 'upload') &&
              traversedField!.hasMany
            const isJoin = traversedField!.type === 'join'

            if (isHasManyRelationship || isJoin) {
              const relatedFieldPath = paths.at(-1)?.path

              if (relatedFieldPath) {
                mutableWhere.and = [
                  ...existingAnd,
                  {
                    [relationshipPath]: {
                      contains: {
                        and: [
                          {
                            [relatedFieldPath]: {
                              [operator]: val,
                            },
                          },
                          relatedCollectionReadPermission.where,
                        ],
                      },
                    },
                  },
                ]

                // The scoped `contains` above fully replaces the user's original filter;
                // so we can remove it from the top-level where clause
                delete mutableWhere[incomingPath]
              }
            } else {
              const accessWhere = prefixWherePaths({
                prefix: relationshipPath,
                where: relatedCollectionReadPermission.where,
              })

              mutableWhere.and = [...existingAnd, accessWhere]
            }
          }
        }
        let fieldPath = path
        // remove locale from end of path
        if (path.endsWith(`.${req.locale}`)) {
          fieldPath = path.slice(0, -(req.locale!.length + 1))
        }
        // remove ".value" from ends of polymorphic relationship paths
        if (
          (field.type === 'relationship' || field.type === 'upload') &&
          Array.isArray(field.relationTo)
        ) {
          fieldPath = fieldPath.replace('.value', '')
        }

        const entityType: 'collections' | 'globals' = collectionSlug ? 'collections' : 'globals'
        const entitySlug = collectionSlug || globalConfig!.slug
        const segments = fieldPath.split('.')

        if (versionFields && ['latest', 'parent', 'snapshot', 'version'].includes(segments[0]!)) {
          segments.shift()
        }

        const entity = collectionSlug
          ? req.payload.collections[collectionSlug]!.config
          : globalConfig!

        if (
          segments.length &&
          hasReadAccessToQueryPath({
            fields: entity.flattenedFields,
            permissions: policies[entityType]![entitySlug]!.fields,
            req,
            resolvedField: field,
            segments,
            shouldShowHiddenFields: showHiddenFields,
          }) !== true
        ) {
          errors.push({ path: fieldPath })
        }
      }

      if (!isNestedHasManyQuery && i > 1) {
        // Remove top collection and reverse array
        // to work backwards from top
        const pathsToQuery = paths.slice(1).reverse()

        pathsToQuery.forEach(
          ({ collectionSlug: pathCollectionSlug, path: subPath }, pathToQueryIndex) => {
            // On the "deepest" collection,
            // validate query of the relationship
            if (pathToQueryIndex === 0) {
              promises.push(
                validateQueryPaths({
                  collectionConfig: req.payload.collections[pathCollectionSlug!]!.config,
                  errors,
                  globalConfig: undefined,
                  overrideAccess,
                  policies,
                  req,
                  showHiddenFields,
                  where: {
                    [subPath]: {
                      [operator]: val,
                    },
                  },
                }),
              )
            }
          },
        )
      }
    }),
  )
  await Promise.all(promises)
}
