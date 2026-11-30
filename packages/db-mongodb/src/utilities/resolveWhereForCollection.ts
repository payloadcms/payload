import type { FlattenedField, Where } from 'payload'

import { Types } from 'mongoose'
import { createArrayFromCommaDelineated, getFieldByPath, QueryError } from 'payload'

type ResolvedCollectionCondition =
  | { matches: 'all-documents' }
  | { matches: 'documents-matching-where'; where: Where }
  | { matches: 'no-documents' }

export function resolveWhereForCollection({
  collectionSlug,
  flattenedFields,
  isQueryablePath,
  usesObjectIDs,
  where,
}: {
  collectionSlug: string
  flattenedFields: FlattenedField[]
  isQueryablePath?: (path: string) => boolean
  usesObjectIDs: boolean
  where: Where
}): ResolvedCollectionCondition {
  const conditions: ResolvedCollectionCondition[] = []

  for (const [rawKey, value] of Object.entries(where)) {
    const key = rawKey === '_id' ? 'id' : rawKey
    const operator = key.toLowerCase()

    // Resolve nested groups before combining them with the surrounding conditions.
    if ((operator === 'and' || operator === 'or') && Array.isArray(value)) {
      conditions.push(
        combineConditions({
          conditions: value.map((nestedWhere) =>
            resolveWhereForCollection({
              collectionSlug,
              flattenedFields,
              isQueryablePath,
              usesObjectIDs,
              where: nestedWhere,
            }),
          ),
          operator,
        }),
      )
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

    if (key !== 'id') {
      const path = key.replace(/__/g, '.')
      const isConfiguredPath =
        isQueryablePath?.(path) ?? hasConfiguredFieldPath({ flattenedFields, path })

      // Missing fields remain nonmatching; valid nested fields keep their original constraints.
      if (!isConfiguredPath) {
        return { matches: 'no-documents' }
      }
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

function hasConfiguredFieldPath({
  flattenedFields,
  path,
}: {
  flattenedFields: FlattenedField[]
  path: string
}): boolean {
  const segments = path.split('.')

  for (let index = 1; index < segments.length; index++) {
    const container = getFieldByPath({
      fields: flattenedFields,
      path: segments.slice(0, index).join('.'),
    })?.field

    // Each parent in the path must contain nested fields; a matching sibling does not count.
    if (!container || !('flattenedFields' in container)) {
      return false
    }
  }

  return Boolean(getFieldByPath({ fields: flattenedFields, path }))
}

function combineConditions({
  conditions,
  operator,
}: {
  conditions: ResolvedCollectionCondition[]
  operator: 'and' | 'or'
}): ResolvedCollectionCondition {
  if (operator === 'and') {
    // One impossible condition makes the entire AND impossible.
    if (conditions.some(({ matches }) => matches === 'no-documents')) {
      return { matches: 'no-documents' }
    }
  } else if (conditions.some(({ matches }) => matches === 'all-documents')) {
    // One satisfied condition makes the entire OR satisfied.
    return { matches: 'all-documents' }
  }

  const filters = conditions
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
      case 'all': {
        const values = typeof value === 'string' ? createArrayFromCommaDelineated(value) : value

        return (
          Array.isArray(values) &&
          values.length > 0 &&
          values.every((value) => value === collectionSlug)
        )
      }
      case 'contains':
        return (
          typeof value === 'string' && collectionSlug.toLowerCase().includes(value.toLowerCase())
        )
      case 'equals':
        return value === collectionSlug
      case 'exists':
        return value === true || value === 'true'
      case 'greater_than':
        return typeof value === 'string' && collectionSlug > value
      case 'greater_than_equal':
        return typeof value === 'string' && collectionSlug >= value
      case 'in':
        return includesCollection({ collectionSlug, constraint: value })
      case 'less_than':
        return typeof value === 'string' && collectionSlug < value
      case 'less_than_equal':
        return typeof value === 'string' && collectionSlug <= value
      case 'like':
      case 'not_like':
        return (
          typeof value === 'string' &&
          value
            .split(' ')
            .every((word) =>
              operator === 'like'
                ? collectionSlug.toLowerCase().includes(word.toLowerCase())
                : !collectionSlug.toLowerCase().includes(word.toLowerCase()),
            )
        )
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
