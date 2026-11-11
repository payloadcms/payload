import type { QueryFilter } from 'mongoose'
import type { FlattenedField, Operator, Payload, PayloadRequest, Where } from 'payload'

import { validOperatorSet } from 'payload/shared'

import { buildAndOrConditions } from './buildAndOrConditions.js'
import { buildSearchParam } from './buildSearchParams.js'

/**
 * Adds a condition to the query so that every condition must match. Merging could replace or
 * combine an existing `$and` or `$or` list, so a key that is already set is added to `$and` instead.
 */
const addCondition = ({
  condition,
  query,
}: {
  condition: object
  query: Record<string, unknown>
}) => {
  for (const [key, value] of Object.entries(condition)) {
    const and = Array.isArray(query.$and) ? query.$and : []

    if (key === '$and' && Array.isArray(value)) {
      query.$and = [...and, ...value]
    } else if (key in query) {
      query.$and = [...and, { [key]: value }]
    } else {
      query[key] = value
    }
  }
}

export async function parseParams({
  branch,
  collectionSlug,
  fields,
  globalSlug,
  locale,
  parentIsLocalized,
  payload,
  req,
  where,
}: {
  branch?: false | string
  collectionSlug?: string
  fields: FlattenedField[]
  globalSlug?: string
  locale?: string
  parentIsLocalized: boolean
  payload: Payload
  req?: Partial<PayloadRequest>
  where: Where
}): Promise<Record<string, unknown>> {
  const result = {} as QueryFilter<any>

  if (typeof where === 'object') {
    // We need to determine if the whereKey is an AND, OR, or a schema path
    for (const relationOrPath of Object.keys(where)) {
      const condition = where[relationOrPath]
      let conditionOperator: '$and' | '$or' | null = null
      if (relationOrPath.toLowerCase() === 'and') {
        conditionOperator = '$and'
      } else if (relationOrPath.toLowerCase() === 'or') {
        conditionOperator = '$or'
      }
      if (Array.isArray(condition)) {
        const builtConditions = await buildAndOrConditions({
          branch,
          collectionSlug,
          fields,
          globalSlug,
          locale,
          parentIsLocalized,
          payload,
          req,
          where: condition,
        })
        if (builtConditions.length > 0 && conditionOperator !== null) {
          addCondition({ condition: { [conditionOperator]: builtConditions }, query: result })
        }
      } else {
        // It's a path - and there can be multiple comparisons on a single path.
        // For example - title like 'test' and title not equal to 'tester'
        // So we need to loop on keys again here to handle each operator independently
        const pathOperators = where[relationOrPath]
        if (typeof pathOperators === 'object') {
          const validOperators: Operator[] = Object.keys(pathOperators).filter((operator) =>
            validOperatorSet.has(operator as Operator),
          ) as Operator[]

          for (const operator of validOperators) {
            const searchParam = await buildSearchParam({
              branch,
              collectionSlug,
              fields,
              globalSlug,
              incomingPath: relationOrPath,
              locale,
              operator,
              parentIsLocalized,
              payload,
              req,
              val: (pathOperators as Record<string, Where>)[operator],
            })

            if (searchParam?.value && searchParam?.path) {
              if (validOperators.length > 1) {
                if (!result.$and) {
                  result.$and = []
                }
                result.$and.push({
                  [searchParam.path]: searchParam.value,
                })
              } else {
                if (result[searchParam.path]) {
                  if (!result.$and) {
                    result.$and = []
                  }

                  result.$and.push({ [searchParam.path]: result[searchParam.path] })
                  result.$and.push({
                    [searchParam.path]: searchParam.value,
                  })
                  delete result[searchParam.path]
                } else {
                  result[searchParam.path] = searchParam.value
                }
              }
            } else if (typeof searchParam?.value === 'object') {
              addCondition({ condition: searchParam.value ?? {}, query: result })
            }
          }
        }
      }
    }
  }

  return result
}
