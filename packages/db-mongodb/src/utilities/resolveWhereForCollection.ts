import type { Where } from 'payload'

import { Types } from 'mongoose'
import { createArrayFromCommaDelineated, QueryError } from 'payload'

type ResolvedCollectionCondition =
  | { matches: 'all-documents' }
  | { matches: 'documents-matching-where'; where: Where }
  | { matches: 'no-condition' }
  | { matches: 'no-documents' }

export function resolveWhereForCollection({
  collectionSlug,
  fieldNames,
  usesObjectIDs,
  where,
}: {
  collectionSlug: string
  fieldNames: Set<string>
  usesObjectIDs: boolean
  where: Where
}): ResolvedCollectionCondition {
  const conditions: ResolvedCollectionCondition[] = []

  for (const [key, value] of Object.entries(where)) {
    const operator = key.toLowerCase()

    // Resolve nested groups before combining them with the surrounding conditions.
    if ((operator === 'and' || operator === 'or') && Array.isArray(value)) {
      conditions.push(
        combineConditions({
          conditions: value.map((nestedWhere) =>
            resolveWhereForCollection({
              collectionSlug,
              fieldNames,
              usesObjectIDs,
              where: nestedWhere,
            }),
          ),
          operator,
        }),
      )
      continue
    }

    // A path without operators adds no condition, as in the query builder.
    if (value && typeof value === 'object' && Object.keys(value).length === 0) {
      continue
    }

    // Collection identity can be resolved without inspecting any document fields.
    if (key === 'relationTo') {
      const isMatchingCollection = matchesCollectionConstraint({
        collectionSlug,
        constraint: value,
      })

      conditions.push({
        matches: isMatchingCollection ? 'all-documents' : 'no-documents',
      })
      continue
    }

    // Preserve the fallback reader's treatment of unavailable fields as nonmatching.
    if (key !== 'id' && !fieldNames.has(key)) {
      return { matches: 'no-documents' }
    }

    let constraint = value

    if (key === 'id' && usesObjectIDs && value && !Array.isArray(value)) {
      const idConstraint = { ...value }

      for (const operator of ['in', 'not_in'] as const) {
        const operand = value[operator]
        const ids = typeof operand === 'string' ? createArrayFromCommaDelineated(operand) : operand

        if (Array.isArray(ids)) {
          idConstraint[operator] = ids.filter((id) => Types.ObjectId.isValid(id))
        }
      }

      constraint = idConstraint
    }

    conditions.push({ matches: 'documents-matching-where', where: { [key]: constraint } })
  }

  return combineConditions({ conditions, operator: 'and' })
}

function combineConditions({
  conditions,
  operator,
}: {
  conditions: ResolvedCollectionCondition[]
  operator: 'and' | 'or'
}): ResolvedCollectionCondition {
  // Skip empty filters and groups, as in the query builder. An empty OR branch must not match everything.
  const activeConditions = conditions.filter(({ matches }) => matches !== 'no-condition')

  if (activeConditions.length === 0) {
    return { matches: 'no-condition' }
  }

  if (operator === 'and') {
    // One impossible condition makes the entire AND impossible.
    if (activeConditions.some(({ matches }) => matches === 'no-documents')) {
      return { matches: 'no-documents' }
    }
  } else if (activeConditions.some(({ matches }) => matches === 'all-documents')) {
    // One satisfied condition makes the entire OR satisfied.
    return { matches: 'all-documents' }
  }

  const filters = activeConditions
    .filter((condition) => condition.matches === 'documents-matching-where')
    .map((condition) => condition.where)

  const [firstFilter] = filters

  // No filters means every AND condition passed, or every OR condition failed.
  if (!firstFilter) {
    return { matches: operator === 'and' ? 'all-documents' : 'no-documents' }
  }

  if (filters.length === 1) {
    return { matches: 'documents-matching-where', where: firstFilter }
  }

  return { matches: 'documents-matching-where', where: { [operator]: filters } }
}

function matchesCollectionConstraint({
  collectionSlug,
  constraint,
}: {
  collectionSlug: string
  constraint: unknown
}): boolean {
  if (!constraint || typeof constraint !== 'object' || Array.isArray(constraint)) {
    throw new QueryError([{ path: 'relationTo' }])
  }

  const matches = Object.entries(constraint).map(([operator, value]) => {
    switch (operator) {
      case 'equals':
        return value === collectionSlug
      case 'exists':
        // Every joined document has a collection, and REST sends booleans as strings.
        return value === true || value === 'true'
      case 'in':
        return includesCollection({ collectionSlug, constraint: value })
      case 'not_equals':
        return value !== collectionSlug
      case 'not_in':
        return !includesCollection({ collectionSlug, constraint: value })
      default:
        throw new QueryError([{ path: `relationTo.${operator}` }])
    }
  })

  return matches.every(Boolean)
}

function includesCollection({
  collectionSlug,
  constraint,
}: {
  collectionSlug: string
  constraint: unknown
}): boolean {
  if (typeof constraint === 'string') {
    return constraint.split(',').includes(collectionSlug)
  }

  return Array.isArray(constraint) && constraint.includes(collectionSlug)
}
