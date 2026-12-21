import type { QueryFilter } from 'mongoose'
import type {
  FlattenedField,
  HasManyRelationshipOperator,
  Operator,
  PathToQuery,
  Payload,
} from 'payload'

import { Types } from 'mongoose'
import { APIError, escapeRegExp, getFieldByPath, getLocalizedPaths } from 'payload'
import { getNestedRelationshipReadConstraint } from 'payload/internal'
import {
  getDateOnlyComparison,
  hasManyRelationshipOperatorSet,
  isNestedRelationshipQuery,
  validOperatorSet,
} from 'payload/shared'

import type { MongooseAdapter } from '../index.js'
import type { OperatorMapKey } from './operatorMap.js'

import { getCollection } from '../utilities/getEntity.js'
import { isObjectID } from '../utilities/isObjectID.js'
import { operatorMap } from './operatorMap.js'
import { sanitizeQueryValue } from './sanitizeQueryValue.js'

/**
 * Relationship values keep the related collection's ID type. ObjectIds are always accepted.
 * Text and number IDs are accepted only when that collection is configured to use them.
 */
const isStoredRelationshipID = ({
  field,
  payload,
  value,
}: {
  field: FlattenedField
  payload: Payload
  value: unknown
}): boolean => {
  if (isObjectID(value)) {
    return true
  }

  if ((field.type !== 'relationship' && field.type !== 'upload') || value == null) {
    return false
  }

  const targets = Array.isArray(field.relationTo) ? field.relationTo : [field.relationTo]

  return targets.some((target) => {
    const customIDType = payload.collections[target]?.customIDType

    if (customIDType === 'text') {
      return typeof value === 'string' && value.length > 0
    }

    if (customIDType === 'number') {
      // `.lean()` skips Mongoose casting. BSON int64 values inside the safe
      // integer range are returned as JavaScript numbers even when the schema
      // stores BigInt. Values outside that range are returned as BSON Long.
      return (
        typeof value === 'bigint' ||
        (typeof value === 'number' && Number.isFinite(value)) ||
        isBSONLong(value)
      )
    }

    return false
  })
}

const isBSONLong = (value: unknown): boolean =>
  typeof value === 'object' && value !== null && '_bsontype' in value && value._bsontype === 'Long'

/**
 * A localized join query stores the requested locale after the join field name,
 * for example `chapters.fr`. A join whose own name equals a locale code, such as
 * `fr`, has no locale suffix and should keep the request locale.
 */
const getJoinQueryLocale = ({
  joinFieldName,
  locale,
  path,
  payload,
}: {
  joinFieldName: string
  locale?: string
  path?: string
  payload: Payload
}): string | undefined => {
  const segments = path?.split('.') ?? []
  const segment = segments.at(-1)

  if (
    segment &&
    segments.at(-2) === joinFieldName &&
    payload.config.localization &&
    payload.config.localization.localeCodes.includes(segment)
  ) {
    return segment
  }

  return locale || payload.config.localization?.defaultLocale
}

type SearchParam = {
  path?: string
  rawQuery?: unknown
  value?: unknown
}

const subQueryOptions = {
  lean: true,
}

/**
 * Convert the Payload key / value / operator into a MongoDB query
 */
export async function buildSearchParam({
  collectionSlug,
  fields,
  globalSlug,
  incomingPath,
  locale,
  operator,
  parentIsLocalized,
  payload,
  val,
}: {
  collectionSlug?: string
  fields: FlattenedField[]
  globalSlug?: string
  incomingPath: string
  locale?: string
  operator: Operator
  parentIsLocalized: boolean
  payload: Payload
  val: unknown
}): Promise<SearchParam | undefined> {
  // Replace GraphQL nested field double underscore formatting
  let sanitizedPath = incomingPath.replace(/__/g, '.')
  if (sanitizedPath === 'id') {
    sanitizedPath = '_id'
  }

  let paths: PathToQuery[] = []

  let hasCustomID = false

  if (sanitizedPath === '_id') {
    const customIDFieldType = collectionSlug
      ? payload.collections[collectionSlug]?.customIDType
      : undefined

    let idFieldType: 'number' | 'text' = 'text'

    if (customIDFieldType) {
      idFieldType = customIDFieldType
      hasCustomID = true
    }

    paths.push({
      collectionSlug,
      complete: true,
      field: {
        name: 'id',
        type: idFieldType,
      } as FlattenedField,
      parentIsLocalized: parentIsLocalized ?? false,
      path: '_id',
    })
  } else {
    paths = getLocalizedPaths({
      collectionSlug,
      fields,
      globalSlug,
      incomingPath: sanitizedPath,
      locale,
      parentIsLocalized,
      payload,
    })
  }

  if (!paths[0]) {
    return undefined
  }

  const [{ field, path }] = paths

  if (
    hasManyRelationshipOperatorSet.has(operator as HasManyRelationshipOperator) &&
    paths.length === 1 &&
    (field.type === 'relationship' || field.type === 'upload') &&
    field.hasMany &&
    typeof field.relationTo === 'string' &&
    isNestedRelationshipQuery(val)
  ) {
    return buildHasManyRelationshipSearchParam({
      field,
      locale,
      nestedWhere: val,
      operator: operator as HasManyRelationshipOperator,
      path,
      payload,
    })
  }

  if (
    operator === 'contains' &&
    paths.length === 1 &&
    field.type === 'join' &&
    typeof field.collection === 'string' &&
    isNestedRelationshipQuery(val)
  ) {
    return buildJoinContainsSearchParam({
      field,
      locale,
      nestedWhere: val,
      payload,
    })
  }

  if (
    (operator === 'contains' || operator === 'like' || operator === 'not_like') &&
    (isNestedRelationshipQuery(val) ||
      (Array.isArray(val) && val.some((entry) => isNestedRelationshipQuery(entry))))
  ) {
    throw new APIError(`Invalid value for "${operator}" on path "${path}": expected a string.`, 400)
  }

  const dateOnlyComparison =
    paths.length === 1
      ? getDateOnlyComparison({
          config: payload.config,
          field,
          operator,
          value: val,
        })
      : undefined

  if (dateOnlyComparison && path) {
    const range = Object.fromEntries(
      dateOnlyComparison.constraints.map((constraint) => [
        operatorMap[constraint.operator],
        constraint.value,
      ]),
    )

    return {
      path,
      value: dateOnlyComparison.isNegated ? { $not: range } : range,
    }
  }

  if (path) {
    const sanitizedQueryValue = sanitizeQueryValue({
      field,
      hasCustomID,
      locale,
      operator,
      parentIsLocalized,
      path,
      payload,
      val,
    })

    if (!sanitizedQueryValue) {
      return undefined
    }

    const { operator: formattedOperator, rawQuery, val: formattedValue } = sanitizedQueryValue

    // A direct field can return its terminal raw query, including `exists`.
    // Nested paths must continue: `exists` on the relationship field returns only
    // `rawQuery` and no operator, which would drop the related-field predicate.
    if (rawQuery && paths.length === 1) {
      return { value: rawQuery }
    }

    const relationshipOperator = formattedOperator ?? (paths.length > 1 ? operator : undefined)

    if (!relationshipOperator) {
      return undefined
    }

    // If there are multiple collections to search through,
    // Recursively build up a list of query constraints
    if (paths.length > 1) {
      // Remove top collection and reverse array
      // to work backwards from top
      const pathsToQuery = paths.slice(1).reverse()
      const parentPaths = paths.slice(0, -1).reverse()

      let relationshipQuery: SearchParam = {
        value: {},
      }

      for (const [i, { collectionSlug, path: subPath }] of pathsToQuery.entries()) {
        // The arrays are reversed together, so both entries describe the same relationship hop.
        const parentField = parentPaths[i]?.field

        if (!parentField) {
          return undefined
        }

        if (!collectionSlug) {
          throw new APIError(`Collection with the slug ${collectionSlug} was not found.`)
        }

        const { collectionConfig, Model: SubModel } = getCollection({
          adapter: payload.db as MongooseAdapter,
          collectionSlug,
        })

        if (i === 0) {
          const subQuery = await SubModel.buildQuery({
            locale,
            payload,
            where: {
              [subPath]: {
                [relationshipOperator]: val,
              },
            },
          })

          const select: Record<string, boolean> = {
            _id: true,
          }

          let joinPath: null | string = null
          let relationshipField: ReturnType<typeof getFieldByPath> = null

          if (parentField.type === 'join') {
            relationshipField = getFieldByPath({
              fields: collectionConfig.flattenedFields,
              path: parentField.on,
            })
            if (!relationshipField) {
              throw new APIError('Relationship field was not found')
            }

            let path = relationshipField.localizedPath
            if (relationshipField.pathHasLocalized && payload.config.localization) {
              path = path.replace(
                '<locale>',
                getJoinQueryLocale({
                  joinFieldName: parentField.name,
                  locale,
                  path: parentPaths[i]?.path,
                  payload,
                }) || payload.config.localization.defaultLocale,
              )
            }
            select[path] = true

            joinPath = path
          }

          if (joinPath) {
            select[joinPath] = true
          }

          const result = await SubModel.find(subQuery).lean().select(select)

          const $in: unknown[] = []

          result.forEach((doc: any) => {
            if (joinPath) {
              let ref = doc

              for (const segment of joinPath.split('.')) {
                if (Array.isArray(ref)) {
                  ref = ref
                    .map((item) => (typeof item === 'object' && item ? item[segment] : undefined))
                    .flat()
                    .filter((item) => item != null)
                } else if (typeof ref === 'object' && ref) {
                  ref = ref[segment]
                } else {
                  ref = undefined
                  break
                }
              }

              if (!relationshipField) {
                return
              }

              if (Array.isArray(ref)) {
                for (const item of ref) {
                  if (
                    isStoredRelationshipID({
                      field: relationshipField.field,
                      payload,
                      value: item,
                    })
                  ) {
                    $in.push(item)
                  }
                }
              } else if (
                isStoredRelationshipID({
                  field: relationshipField.field,
                  payload,
                  value: ref,
                })
              ) {
                $in.push(ref)
              }
            } else {
              const stringID = doc._id.toString()
              if (Types.ObjectId.isValid(stringID)) {
                $in.push(doc._id)
              } else {
                $in.push(stringID)
              }
            }
          })

          if (pathsToQuery.length === 1) {
            return {
              path: joinPath ? '_id' : path,
              value: { $in },
            }
          }

          const nextSubPath = pathsToQuery[i + 1]?.path

          if (nextSubPath) {
            relationshipQuery = {
              value: joinPath ? { _id: { $in } } : { [nextSubPath]: { $in } },
            }
          }

          continue
        }

        const subQuery = relationshipQuery.value as QueryFilter<any>

        /**
         * Follow this join back to its parent IDs.
         * For example, matching songs yield album IDs, then artist IDs.
         */
        if (parentField.type === 'join') {
          const relationshipField = getFieldByPath({
            fields: collectionConfig.flattenedFields,
            path: parentField.on,
          })
          if (!relationshipField) {
            throw new APIError('Relationship field was not found')
          }

          let joinPath = relationshipField.localizedPath
          if (relationshipField.pathHasLocalized && payload.config.localization) {
            joinPath = joinPath.replace(
              '<locale>',
              getJoinQueryLocale({
                joinFieldName: parentField.name,
                locale,
                path: parentPaths[i]?.path,
                payload,
              }) || payload.config.localization.defaultLocale,
            )
          }

          const $in = await SubModel.distinct(joinPath, subQuery)
          if (i + 1 === pathsToQuery.length) {
            return { path: '_id', value: { $in } }
          }

          relationshipQuery = { value: { _id: { $in } } }
          continue
        }

        const result = await SubModel.find(subQuery, subQueryOptions)

        const $in = result.map((doc) => doc._id)

        // If it is the last recursion
        // then pass through the search param
        if (i + 1 === pathsToQuery.length) {
          relationshipQuery = {
            path,
            value: { $in },
          }
        } else {
          const nextSubPath = pathsToQuery[i + 1]?.path
          if (nextSubPath) {
            relationshipQuery = {
              value: {
                [nextSubPath]: { $in },
              },
            }
          }
        }
      }

      return relationshipQuery
    }

    if (formattedOperator && validOperatorSet.has(formattedOperator as Operator)) {
      const operatorKey = operatorMap[formattedOperator as OperatorMapKey]

      if (field.type === 'relationship' || field.type === 'upload') {
        let hasNumberIDRelation
        let multiIDCondition = '$or'
        if (operatorKey === '$ne') {
          multiIDCondition = '$and'
        }

        const result = {
          value: {
            [multiIDCondition]: [{ [path]: { [operatorKey]: formattedValue } }],
          },
        }

        if (typeof formattedValue === 'string') {
          if (Types.ObjectId.isValid(formattedValue)) {
            result.value[multiIDCondition]?.push({
              [path]: { [operatorKey]: new Types.ObjectId(formattedValue) },
            })
          } else {
            ;(Array.isArray(field.relationTo) ? field.relationTo : [field.relationTo]).forEach(
              (relationTo) => {
                const isRelatedToCustomNumberID =
                  payload.collections[relationTo]?.customIDType === 'number'

                if (isRelatedToCustomNumberID) {
                  hasNumberIDRelation = true
                }
              },
            )

            if (hasNumberIDRelation) {
              result.value[multiIDCondition]?.push({
                [path]: { [operatorKey]: parseFloat(formattedValue) },
              })
            }
          }
        }

        const length = result.value[multiIDCondition]?.length

        if (typeof length === 'number' && length > 1) {
          return result
        }
      }

      if (formattedOperator === 'like' && typeof formattedValue === 'string') {
        const words = formattedValue.split(' ')

        const result = {
          value: {
            $and: words.map((word) => ({
              [path]: {
                $options: 'i',
                $regex: escapeRegExp(word),
              },
            })),
          },
        }

        return result
      }

      if (formattedOperator === 'not_like' && typeof formattedValue === 'string') {
        const words = formattedValue.split(' ')

        const result = {
          value: {
            $and: words.map((word) => ({
              [path]: {
                $not: {
                  $options: 'i',
                  $regex: escapeRegExp(word),
                },
              },
            })),
          },
        }

        return result
      }

      // Some operators like 'near' need to define a full query
      // so if there is no operator key, just return the value
      if (!operatorKey) {
        return {
          path,
          value: formattedValue,
        }
      }

      return {
        path,
        value: { [operatorKey]: formattedValue },
      }
    }
  }
  return undefined
}

/**
 * Builds a MongoDB condition for an operator containing a nested has-many relationship query.
 *
 * First, it finds IDs from the related collection that match the nested query. The parent
 * collection can then use `$in` or `$nin` against its stored relationship IDs.
 *
 * @example
 * ```ts
 * // Input
 * { ingredients: { not_equals: { isHealthy: { equals: false } } } }
 *
 * // Simplified MongoDB result, after finding the matching ingredient IDs
 * { ingredients: { $nin: [unhealthyIngredientID] } }
 * ```
 */
async function buildHasManyRelationshipSearchParam({
  field,
  locale,
  nestedWhere,
  operator,
  path,
  payload,
}: {
  field: FlattenedField
  locale?: string
  nestedWhere: unknown
  operator: HasManyRelationshipOperator
  path: string
  payload: Payload
}): Promise<SearchParam | undefined> {
  if (
    (field.type !== 'relationship' && field.type !== 'upload') ||
    !field.hasMany ||
    typeof field.relationTo !== 'string' ||
    !isNestedRelationshipQuery(nestedWhere)
  ) {
    return undefined
  }

  const { Model: RelatedModel } = getCollection({
    adapter: payload.db as MongooseAdapter,
    collectionSlug: field.relationTo,
  })
  const pathLocale = payload.config.localization
    ? payload.config.localization.localeCodes.find(
        (localeCode) => path.split('.').at(-1) === localeCode,
      )
    : undefined
  const matchingRelatedDocumentsQuery = await RelatedModel.buildQuery({
    locale: pathLocale ?? locale,
    payload,
    where: nestedWhere,
  })

  const findRelatedDocumentIDs = async (query: Record<string, unknown>) =>
    (await RelatedModel.find(query).lean().select({ _id: true })).map((document) => document._id)

  switch (operator) {
    case 'contains': {
      const matchingRelatedDocumentIDs = await findRelatedDocumentIDs(matchingRelatedDocumentsQuery)

      return {
        path,
        value: { $in: matchingRelatedDocumentIDs },
      }
    }

    case 'equals': {
      // Every related document satisfies an empty nested query.
      if (!Object.keys(matchingRelatedDocumentsQuery).length) {
        return {
          path,
          value: { $nin: [] },
        }
      }

      const readConstraint = getNestedRelationshipReadConstraint(nestedWhere)

      // Related documents the caller cannot read must not affect the result, so they count as
      // matching. Only the read constraint is inverted; the caller's query is never inverted.
      const readableRelatedDocumentsQuery = readConstraint
        ? await RelatedModel.buildQuery({
            locale: pathLocale ?? locale,
            payload,
            where: readConstraint,
          })
        : undefined

      // MongoDB rejects `$near` and `$text` when they are inverted with `$nor`. Check the parent
      // instead: none of its IDs may fall outside the matching IDs.
      const matchingRelatedDocumentIDs = await findRelatedDocumentIDs(
        readableRelatedDocumentsQuery
          ? {
              $or: [matchingRelatedDocumentsQuery, { $nor: [readableRelatedDocumentsQuery] }],
            }
          : matchingRelatedDocumentsQuery,
      )

      return {
        path,
        value: { $not: { $elemMatch: { $nin: matchingRelatedDocumentIDs } } },
      }
    }

    case 'not_equals': {
      const matchingRelatedDocumentIDs = await findRelatedDocumentIDs(matchingRelatedDocumentsQuery)

      return {
        path,
        value: { $nin: matchingRelatedDocumentIDs },
      }
    }
  }
}

/**
 * Builds a MongoDB condition for a `contains` query nested on a join field.
 *
 * Finds documents in the joined collection that match the nested query, then follows the join's
 * `on` relationship to collect the parent IDs those documents point back to. Because the nested
 * query resolves against a single joined document, the user's filter and any injected access
 * constraint must be satisfied by the same document.
 */
async function buildJoinContainsSearchParam({
  field,
  locale,
  nestedWhere,
  payload,
}: {
  field: FlattenedField
  locale?: string
  nestedWhere: unknown
  payload: Payload
}): Promise<SearchParam | undefined> {
  if (
    field.type !== 'join' ||
    typeof field.collection !== 'string' ||
    !isNestedRelationshipQuery(nestedWhere)
  ) {
    return undefined
  }

  const { collectionConfig, Model: JoinedModel } = getCollection({
    adapter: payload.db as MongooseAdapter,
    collectionSlug: field.collection,
  })

  const relationshipField = getFieldByPath({
    fields: collectionConfig.flattenedFields,
    path: field.on,
  })

  if (!relationshipField) {
    throw new APIError('Relationship field was not found')
  }

  let joinPath = relationshipField.localizedPath
  if (relationshipField.pathHasLocalized && payload.config.localization) {
    joinPath = joinPath.replace('<locale>', locale || payload.config.localization.defaultLocale)
  }

  const subQuery = await JoinedModel.buildQuery({
    locale,
    payload,
    where: nestedWhere,
  })

  const parentIDs = await JoinedModel.distinct(joinPath, subQuery)

  return {
    path: '_id',
    value: { $in: parentIDs },
  }
}
