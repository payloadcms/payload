import type { SanitizedCollectionConfig } from '../../collections/config/types.js'
import type { FlattenedField } from '../../fields/config/types.js'
import type { SanitizedGlobalConfig } from '../../globals/config/types.js'
import type { Operator, PayloadRequest, Where, WhereField } from '../../types/index.js'
import type { EntityPolicies } from './types.js'

import { QueryError } from '../../errors/QueryError.js'
import { validOperatorSet } from '../../types/constants.js'
import { validateSearchParam } from './validateSearchParams.js'

type Args = {
  errors?: { path: string }[]
  overrideAccess: boolean
  // TODO: Rename to permissions or entityPermissions in 4.0
  policies?: EntityPolicies
  polymorphicJoin?: boolean
  req: PayloadRequest
  showHiddenFields?: boolean
  versionFields?: FlattenedField[]
  where: Where
} & (
  | {
      collectionConfig: SanitizedCollectionConfig
      globalConfig?: never | undefined
    }
  | {
      collectionConfig?: never | undefined
      globalConfig: SanitizedGlobalConfig
    }
)

export async function validateQueryPaths({
  collectionConfig,
  errors = [],
  globalConfig,
  overrideAccess,
  policies = {
    collections: {},
    globals: {},
  },
  polymorphicJoin,
  req,
  showHiddenFields,
  versionFields,
  where,
}: Args): Promise<void> {
  // Keep the original query object: validating related fields can add read
  // constraints that must remain on the expression executed by the adapter.
  if (
    polymorphicJoin &&
    collectionConfig &&
    !canMatchJoinCollection({ collectionSlug: collectionConfig.slug, where })
  ) {
    return
  }

  const fields = versionFields || (globalConfig || collectionConfig).flattenedFields

  if (typeof where === 'object') {
    // We need to determine if the whereKey is an AND, OR, or a schema path
    const promises: Promise<void>[] = []
    for (const path in where) {
      const constraint = where[path]

      if (['and', 'or'].includes(path.toLowerCase()) && Array.isArray(constraint)) {
        for (const item of constraint) {
          if (collectionConfig) {
            promises.push(
              validateQueryPaths({
                collectionConfig,
                errors,
                overrideAccess,
                policies,
                polymorphicJoin,
                req,
                showHiddenFields,
                versionFields,
                where: item,
              }),
            )
          } else {
            promises.push(
              validateQueryPaths({
                errors,
                globalConfig,
                overrideAccess,
                policies,
                polymorphicJoin,
                req,
                showHiddenFields,
                versionFields,
                where: item,
              }),
            )
          }
        }
      } else if (Array.isArray(constraint)) {
        errors.push({ path })
      } else if (!Array.isArray(constraint)) {
        for (const operator in constraint) {
          const val = constraint[operator as keyof typeof constraint]
          if (validOperatorSet.has(operator as Operator)) {
            promises.push(
              validateSearchParam({
                collectionConfig,
                constraint: where as WhereField,
                errors,
                fields,
                globalConfig,
                operator,
                overrideAccess,
                path,
                policies,
                polymorphicJoin,
                req,
                showHiddenFields,
                val,
                versionFields,
              }),
            )
          } else {
            errors.push({ path: `${path}.${operator}` })
          }
        }
      }
    }

    await Promise.all(promises)
    if (errors.length > 0) {
      throw new QueryError(errors)
    }
  }
}

/** Only an explicit discriminator can rule out a target collection. */
function canMatchJoinCollection({
  collectionSlug,
  where,
}: {
  collectionSlug: string
  where: Where
}): boolean {
  if (!where || typeof where !== 'object' || Array.isArray(where)) {
    return true
  }

  for (const [key, constraint] of Object.entries(where)) {
    if (
      key === 'relationTo' &&
      constraint &&
      typeof constraint === 'object' &&
      !Array.isArray(constraint) &&
      Object.keys(constraint).length === 1 &&
      typeof constraint.equals === 'string' &&
      constraint.equals !== collectionSlug
    ) {
      return false
    }

    // Adapters omit empty logical groups. They cannot prove a branch false.
    if (
      ['and', 'or'].includes(key.toLowerCase()) &&
      Array.isArray(constraint) &&
      constraint.length
    ) {
      const matches = constraint.map((condition) =>
        canMatchJoinCollection({ collectionSlug, where: condition }),
      )
      if (key.toLowerCase() === 'and' ? matches.includes(false) : !matches.includes(true)) {
        return false
      }
    }
  }
  return true
}
