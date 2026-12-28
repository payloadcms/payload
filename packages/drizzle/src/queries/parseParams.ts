import type { SQL, SQLWrapper, Table } from 'drizzle-orm'
import type {
  Collection,
  FlattenedField,
  HasManyRelationshipOperator,
  Operator,
  Sort,
  Where,
} from 'payload'

import {
  aliasedTable,
  and,
  eq,
  exists,
  getTableName,
  inArray,
  isNotNull,
  isNull,
  like,
  notExists,
  or,
  sql,
} from 'drizzle-orm'
import { PgUUID } from 'drizzle-orm/pg-core'
import {
  APIError,
  createArrayFromCommaDelineated,
  getFieldByPath,
  getLocalizedPaths,
  QueryError,
} from 'payload'
import { getNestedRelationshipReadConstraint } from 'payload/internal'
import {
  hasManyRelationshipOperatorSet,
  isNestedRelationshipQuery,
  validOperatorSet,
} from 'payload/shared'
import toSnakeCase from 'to-snake-case'
import { validate as uuidValidate } from 'uuid'

import type { DrizzleAdapter, GenericColumn } from '../types.js'
import type { BuildQueryJoinAliases } from './buildQuery.js'
import type { DrizzleResolvedOperator } from './operatorMap.js'

import { escapeSQLValue } from '../utilities/escapeSQLValue.js'
import { getNameFromDrizzleTable } from '../utilities/getNameFromDrizzleTable.js'
import { isValidStringID } from '../utilities/isValidStringID.js'
import { DistinctSymbol, isRawConstraint } from '../utilities/rawConstraint.js'
import { buildAndOrConditions } from './buildAndOrConditions.js'
import { buildJSONStringEquals } from './buildJSONStringEquals.js'
import { buildOperatorConstraint } from './buildOperatorConstraint.js'
import { getTableAlias } from './getTableAlias.js'
import { getTableColumnFromPath } from './getTableColumnFromPath.js'
import { resolveRelationshipPath } from './resolveRelationshipPath.js'
import { sanitizeQueryValue } from './sanitizeQueryValue.js'

export type QueryContext = { rawSort?: SQL; sort: Sort }

type Args = {
  adapter: DrizzleAdapter
  aliasTable?: Table
  context: QueryContext
  fields: FlattenedField[]
  joins: BuildQueryJoinAliases
  locale?: string
  parentIsLocalized: boolean
  selectFields: Record<string, GenericColumn>
  selectLocale?: boolean
  tableName: string
  where: Where
}

/**
 * Negated operators that match a document when none of its rows, such as array rows or hasMany
 * values, matches the positive operator.
 */
const positiveOperatorByNegated: Partial<Record<Operator, Operator>> = {
  not_equals: 'equals',
  not_in: 'in',
  not_like: 'like',
}

export function parseParams({
  adapter,
  aliasTable,
  context,
  fields,
  joins,
  locale,
  parentIsLocalized,
  selectFields,
  selectLocale,
  tableName,
  where,
}: Args): SQL {
  let result: SQL
  const constraints: SQL[] = []

  if (typeof where === 'object' && Object.keys(where).length > 0) {
    // We need to determine if the whereKey is an AND, OR, or a schema path
    for (const relationOrPath of Object.keys(where)) {
      if (relationOrPath) {
        const condition = where[relationOrPath]
        let conditionOperator: typeof and | typeof or
        if (relationOrPath.toLowerCase() === 'and') {
          conditionOperator = and
        } else if (relationOrPath.toLowerCase() === 'or') {
          conditionOperator = or
        }
        if (Array.isArray(condition)) {
          const builtConditions = buildAndOrConditions({
            adapter,
            aliasTable,
            context,
            fields,
            joins,
            locale,
            parentIsLocalized,
            selectFields,
            selectLocale,
            tableName,
            where: condition,
          })
          if (builtConditions.length > 0) {
            // A where object can hold both `and` and `or` groups, so every group must constrain the result
            constraints.push(conditionOperator(...builtConditions))
          }
        } else {
          // It's a path - and there can be multiple comparisons on a single path.
          // For example - title like 'test' and title not equal to 'tester'
          // So we need to loop on keys again here to handle each operator independently
          const path = relationOrPath.replace(/__/g, '.')
          const pathOperators = where[relationOrPath]
          if (typeof pathOperators === 'object') {
            for (let operator of Object.keys(pathOperators)) {
              if (validOperatorSet.has(operator as Operator)) {
                const val = where[relationOrPath][operator]
                const originalOperator = operator as Operator

                if (
                  hasManyRelationshipOperatorSet.has(operator as HasManyRelationshipOperator) &&
                  isNestedRelationshipQuery(val) &&
                  !isRawConstraint(val)
                ) {
                  const relationshipPath = resolveRelationshipPath({
                    adapter,
                    fields,
                    locale,
                    parentIsLocalized,
                    path,
                  })

                  if (
                    relationshipPath?.field.hasMany &&
                    typeof relationshipPath.field.relationTo === 'string'
                  ) {
                    constraints.push(
                      buildHasManyRelationshipCondition({
                        adapter,
                        aliasTable,
                        fields,
                        locale,
                        operator: operator as HasManyRelationshipOperator,
                        parentIsLocalized,
                        relationOrPath,
                        tableName,
                        where: val,
                      }),
                    )
                    continue
                  }

                  // A join points to many related documents. Expanding the nested query into
                  // prefixed dot-paths reuses the join's shared table alias, so every condition is
                  // evaluated against the same joined row (same-document `contains` semantics).
                  if (operator === 'contains' && !relationshipPath) {
                    const joinField = getFieldByPath({
                      fields,
                      path,
                    })?.field

                    if (joinField?.type === 'join') {
                      constraints.push(
                        parseParams({
                          adapter,
                          aliasTable,
                          context,
                          fields,
                          joins,
                          locale,
                          parentIsLocalized,
                          selectFields,
                          selectLocale,
                          tableName,
                          where: prefixJoinContainsWhere({
                            prefix: relationOrPath,
                            where: val,
                          }),
                        }),
                      )
                      continue
                    }
                  }
                }

                const presence = resolvePolymorphicPresence({
                  adapter,
                  fields,
                  locale,
                  operator,
                  parentIsLocalized,
                  path,
                  value: val,
                })
                // A presence check has no ID to match. Passing null keeps all target ID types.
                const columnValue = presence ? null : val

                if (
                  positiveOperatorByNegated[operator as Operator] &&
                  (!presence || presence.comparesRows) &&
                  comparesDocumentRows({
                    adapter,
                    aliasTable,
                    fields,
                    isBarePolymorphicPresence: presence?.isBare,
                    locale,
                    operator,
                    parentIsLocalized,
                    relationOrPath,
                    tableName,
                    val: columnValue,
                  })
                ) {
                  constraints.push(
                    buildNoRowMatchesCondition({
                      adapter,
                      aliasTable,
                      context,
                      fields,
                      locale,
                      operator,
                      parentIsLocalized,
                      relationOrPath,
                      tableName,
                      val,
                    }),
                  )
                  continue
                }

                if (operator === 'all' && !isRawConstraint(val)) {
                  constraints.push(
                    buildAllCondition({
                      adapter,
                      aliasTable,
                      context,
                      fields,
                      joins,
                      locale,
                      parentIsLocalized,
                      relationOrPath,
                      tableName,
                      value: val,
                    }),
                  )
                  continue
                }

                const {
                  columnName,
                  columns,
                  constraints: queryConstraints,
                  field,
                  getNotNullColumnByValue,
                  pathSegments,
                  rawColumn,
                  table,
                } = getTableColumnFromPath({
                  adapter,
                  aliasTable,
                  collectionPath: relationOrPath,
                  fields,
                  isBarePolymorphicPresence: presence?.isBare,
                  joins,
                  locale,
                  parentIsLocalized,
                  pathSegments: path.split('.'),
                  selectFields,
                  selectLocale,
                  tableName,
                  value: columnValue,
                })

                const resolvedColumn =
                  rawColumn ||
                  (aliasTable && tableName === getNameFromDrizzleTable(table)
                    ? aliasTable[columnName]
                    : table[columnName])

                if (val === DistinctSymbol) {
                  selectFields['_selected'] = resolvedColumn
                  break
                }

                queryConstraints.forEach(({ columnName: col, table: constraintTable, value }) => {
                  if (typeof value === 'string' && value.indexOf('%') > -1) {
                    constraints.push(adapter.operators.like(constraintTable[col], value))
                  } else {
                    constraints.push(adapter.operators.equals(constraintTable[col], value))
                  }
                })

                if (
                  (['json', 'richText'].includes(field.type) ||
                    (field.type === 'blocks' && adapter.blocksAsJSON)) &&
                  Array.isArray(pathSegments) &&
                  pathSegments.length > 1
                ) {
                  if (field.type === 'json' && operator === 'equals' && typeof val === 'string') {
                    constraints.push(
                      buildJSONStringEquals({
                        adapter,
                        column: resolvedColumn,
                        pathSegments,
                        value: val,
                      }),
                    )
                    break
                  }

                  if (adapter.name === 'postgres') {
                    const constraint = adapter.createJSONQuery({
                      column: rawColumn || table[columnName],
                      operator,
                      pathSegments,
                      value: val,
                    })

                    constraints.push(sql.raw(constraint))
                    break
                  }

                  const segments = pathSegments.slice(1)
                  segments.unshift(table[columnName].name)

                  if (field.type === 'richText') {
                    // use the table name from the nearest join to handle blocks, arrays, etc. or use the tableName arg
                    const jsonTable =
                      joins.length === 0
                        ? tableName
                        : joins[joins.length - 1].table[
                            Object.getOwnPropertySymbols(joins[joins.length - 1].table)[0]
                          ]
                    const jsonQuery = adapter.createJSONQuery({
                      operator,
                      pathSegments: segments,
                      table: jsonTable,
                      treatAsArray: ['children'],
                      treatRootAsArray: true,
                      value: val,
                    })

                    constraints.push(sql.raw(jsonQuery))
                    break
                  }

                  const jsonQuery = adapter.convertPathToJSONTraversal(pathSegments)
                  const operatorKeys: Record<string, { operator: string; wildcard: string }> = {
                    contains: { operator: 'like', wildcard: '%' },
                    equals: { operator: '=', wildcard: '' },
                    exists: { operator: val === true ? 'is not null' : 'is null', wildcard: '' },
                    in: { operator: 'in', wildcard: '' },
                    like: { operator: 'like', wildcard: '%' },
                    not_equals: { operator: '<>', wildcard: '' },
                    not_in: { operator: 'not in', wildcard: '' },
                    not_like: { operator: 'not like', wildcard: '%' },
                  }

                  let formattedValue = val
                  if (
                    adapter.name === 'sqlite' &&
                    operator === 'equals' &&
                    (typeof val === 'number' || typeof val === 'boolean')
                  ) {
                    formattedValue = val
                  } else if (['in', 'not_in'].includes(operator) && Array.isArray(val)) {
                    formattedValue = `(${val
                      .map((v) => {
                        const escaped = escapeSQLValue(v)
                        return typeof v === 'string' ? `'${escaped}'` : String(escaped)
                      })
                      .join(',')})`
                  } else {
                    formattedValue = `'${operatorKeys[operator].wildcard}${escapeSQLValue(val)}${operatorKeys[operator].wildcard}'`
                  }
                  if (operator === 'exists') {
                    formattedValue = ''
                  }

                  let jsonQuerySelector = `${table[columnName].name}${jsonQuery}`

                  if (adapter.name === 'sqlite' && operator === 'not_like') {
                    jsonQuerySelector = `COALESCE(${table[columnName].name}${jsonQuery}, '')`
                  }

                  const rawSQLQuery = `${jsonQuerySelector} ${operatorKeys[operator].operator} ${formattedValue}`

                  constraints.push(sql.raw(rawSQLQuery))

                  break
                }

                if (presence) {
                  if (
                    !columns?.length ||
                    columns.length !== presence.targetCount ||
                    columns.some((column) => !column?.rawColumn)
                  ) {
                    throw new QueryError([{ path: relationOrPath }])
                  }

                  // Only one target column can be populated, so an empty relationship needs all nulls.
                  constraints.push(
                    presence.exists
                      ? or(...columns.map(({ rawColumn }) => isNotNull(rawColumn)))!
                      : and(...columns.map(({ rawColumn }) => isNull(rawColumn)))!,
                  )
                  continue
                }

                if (getNotNullColumnByValue) {
                  const columnName = getNotNullColumnByValue(val)
                  if (columnName) {
                    constraints.push(isNotNull(table[columnName]))
                  } else {
                    throw new QueryError([{ path: relationOrPath }])
                  }
                  break
                }

                if (
                  operator === 'like' &&
                  (field.type === 'number' ||
                    field.type === 'relationship' ||
                    field.type === 'upload' ||
                    table[columnName].columnType === 'PgUUID')
                ) {
                  operator = 'equals'
                }

                if (operator === 'like') {
                  constraints.push(
                    and(
                      ...val.split(' ').map((word) =>
                        buildOperatorConstraint({
                          adapter,
                          column: table[columnName],
                          field,
                          locale,
                          originalOperator,
                          path: relationOrPath,
                          resolvedOperator: 'like',
                          value: `%${word}%`,
                        }),
                      ),
                    ),
                  )
                  break
                }

                const sanitizedQueryValue = sanitizeQueryValue({
                  adapter,
                  columns,
                  field,
                  isUUID: table?.[columnName] instanceof PgUUID,
                  operator,
                  relationOrPath,
                  val,
                })

                if (sanitizedQueryValue === null) {
                  break
                }

                const {
                  columns: queryColumns,
                  operator: queryOperator,
                  value: queryValue,
                } = sanitizedQueryValue

                // Handle polymorphic relationships by value
                if (queryColumns) {
                  if (!queryColumns.length) {
                    break
                  }

                  let wrapOperator = or

                  if (queryValue === null && ['equals', 'not_equals'].includes(operator)) {
                    if (operator === 'equals') {
                      wrapOperator = and
                    }

                    constraints.push(
                      wrapOperator(
                        ...queryColumns.map(({ rawColumn }) =>
                          operator === 'equals' ? isNull(rawColumn) : isNotNull(rawColumn),
                        ),
                      ),
                    )
                    break
                  }

                  if (['not_equals', 'not_in'].includes(operator)) {
                    wrapOperator = and
                  }

                  constraints.push(
                    wrapOperator(
                      ...queryColumns.map(({ rawColumn, value }) =>
                        buildOperatorConstraint({
                          adapter,
                          column: rawColumn,
                          field,
                          locale,
                          originalOperator,
                          path: relationOrPath,
                          resolvedOperator: queryOperator as DrizzleResolvedOperator,
                          value,
                        }),
                      ),
                    ),
                  )

                  break
                }

                if (queryOperator === 'not_equals' && queryValue !== null) {
                  constraints.push(
                    or(
                      isNull(resolvedColumn),
                      buildOperatorConstraint({
                        adapter,
                        column: resolvedColumn,
                        field,
                        locale,
                        originalOperator,
                        path: relationOrPath,
                        resolvedOperator: 'not_equals',
                        value: queryValue,
                      }),
                    ),
                  )
                  break
                }

                if (
                  (field.type === 'relationship' || field.type === 'upload') &&
                  Array.isArray(queryValue) &&
                  queryOperator === 'not_in'
                ) {
                  constraints.push(
                    sql`(${adapter.operators.not_in(table[columnName], queryValue)} OR
                    ${table[columnName]}
                    IS
                    NULL)`,
                  )

                  break
                }

                if (operator === 'equals' && queryValue === null) {
                  constraints.push(isNull(resolvedColumn))
                  break
                }

                if (operator === 'not_equals' && queryValue === null) {
                  constraints.push(isNotNull(resolvedColumn))
                  break
                }

                if (field.type === 'point' && adapter.name === 'postgres') {
                  switch (operator) {
                    case 'intersects': {
                      constraints.push(
                        sql`ST_Intersects(${table[columnName]}, ST_GeomFromGeoJSON(${JSON.stringify(queryValue)}))`,
                      )
                      break
                    }

                    case 'near': {
                      const [lng, lat, maxDistance, minDistance] = queryValue as number[]
                      const geoConstraints: SQL[] = []

                      if (typeof maxDistance === 'number' && !Number.isNaN(maxDistance)) {
                        geoConstraints.push(
                          sql`ST_DWithin(${table[columnName]}::geography, ST_SetSRID(ST_MakePoint(${lng}, ${lat}), 4326)::geography, ${maxDistance})`,
                        )
                      }

                      if (typeof minDistance === 'number' && !Number.isNaN(minDistance)) {
                        geoConstraints.push(
                          sql`ST_Distance(${table[columnName]}::geography, ST_SetSRID(ST_MakePoint(${lng}, ${lat}), 4326)::geography) >= ${minDistance}`,
                        )
                      }
                      if (geoConstraints.length) {
                        context.sort = relationOrPath
                        context.rawSort = sql`${table[columnName]} <-> ST_SetSRID(ST_MakePoint(${lng}, ${lat}), 4326)`
                        constraints.push(and(...geoConstraints))
                      }
                      break
                    }

                    case 'within': {
                      constraints.push(
                        sql`ST_Within(${table[columnName]}, ST_GeomFromGeoJSON(${JSON.stringify(queryValue)}))`,
                      )
                      break
                    }

                    default:
                      break
                  }
                  break
                }

                const orConditions: SQL<unknown>[] = []
                let resolvedQueryValue = queryValue
                if (
                  operator === 'in' &&
                  Array.isArray(queryValue) &&
                  queryValue.some((v) => v === null)
                ) {
                  orConditions.push(isNull(resolvedColumn))
                  resolvedQueryValue = queryValue.filter((v) => v !== null)
                }

                if (
                  operator === 'contains' &&
                  Array.isArray(queryValue) &&
                  'hasMany' in field &&
                  field.hasMany &&
                  ['number', 'select', 'text'].includes(field.type)
                ) {
                  // Create OR conditions for each value in the array
                  orConditions.push(
                    ...queryValue.map((val) =>
                      buildOperatorConstraint({
                        adapter,
                        column: resolvedColumn,
                        field,
                        locale,
                        originalOperator,
                        path: relationOrPath,
                        resolvedOperator: queryOperator as DrizzleResolvedOperator,
                        value: val,
                      }),
                    ),
                  )
                  // Set constraint to combine all OR conditions
                  const constraint = orConditions.length > 0 ? or(...orConditions) : undefined
                  if (constraint) {
                    constraints.push(constraint)
                  }
                  break
                }

                let constraint = buildOperatorConstraint({
                  adapter,
                  column: resolvedColumn,
                  field,
                  locale,
                  originalOperator,
                  path: relationOrPath,
                  resolvedOperator: queryOperator as DrizzleResolvedOperator,
                  value: resolvedQueryValue,
                })

                if (
                  adapter.limitedBoundParameters &&
                  (operator === 'in' || operator === 'not_in') &&
                  relationOrPath === 'id' &&
                  Array.isArray(queryValue)
                ) {
                  let isInvalid = false
                  for (const val of queryValue) {
                    if (typeof val === 'number' || val === null) {
                      continue
                    }
                    if (typeof val === 'string') {
                      if (!isValidStringID(val)) {
                        isInvalid = true
                        break
                      } else {
                        continue
                      }
                    }
                    isInvalid = true
                    break
                  }

                  if (isInvalid) {
                    throw new APIError(`Invalid ID value in ${JSON.stringify(queryValue)}`)
                  }

                  constraints.push(
                    sql.raw(
                      `"${getTableName(resolvedColumn.table)}"."${resolvedColumn.name}" ${operator === 'in' ? 'IN' : 'NOT IN'} (${queryValue
                        .map((e) => {
                          if (e === null) {
                            return `NULL`
                          }

                          if (typeof e === 'number') {
                            return e
                          }

                          return `'${e}'`
                        })
                        .join(',')})`,
                    ),
                  )
                  break
                }

                if (orConditions.length) {
                  orConditions.push(constraint)
                  constraint = or(...orConditions)
                }
                constraints.push(constraint)
              }
            }
          }
        }
      }
    }
  }
  if (constraints.length > 0) {
    result = and(...constraints)
  }

  return result
}

function resolvePolymorphicPresence({
  operator,
  path,
  value,
  ...args
}: {
  operator: string
  path: string
  value: unknown
} & Pick<Args, 'adapter' | 'fields' | 'locale' | 'parentIsLocalized'>) {
  let exists: boolean
  if (
    (operator === 'equals' || operator === 'not_equals') &&
    (value === null || value === 'null')
  ) {
    exists = operator === 'not_equals'
  } else if (
    operator === 'exists' &&
    (typeof value === 'boolean' || value === 'true' || value === 'false')
  ) {
    exists = value === true || value === 'true'
  } else {
    return
  }

  // Resolve the full path first in case a group has a field named `value`.
  let relationship = resolveRelationshipPath({ ...args, path })
  const isBare = Boolean(relationship)
  if (!relationship && path.endsWith('.value')) {
    relationship = resolveRelationshipPath({ ...args, path: path.slice(0, -'.value'.length) })
  }

  if (
    !relationship ||
    relationship.field.hasMany ||
    !Array.isArray(relationship.field.relationTo)
  ) {
    return
  }

  return {
    comparesRows:
      relationship.arrayPositionIndices.length > 0 ||
      (relationship.isLocalized && relationship.locale === 'all'),
    exists,
    isBare,
    targetCount: relationship.field.relationTo.length,
  }
}

type NegatedComparisonArgs = {
  adapter: DrizzleAdapter
  aliasTable?: Table
  fields: FlattenedField[]
  locale?: string
  operator: string
  parentIsLocalized: boolean
  relationOrPath: string
  tableName: string
  val: unknown
}

/**
 * Whether a negated operator compares rows stored on the document itself, such as array rows or
 * hasMany values. Then the document matches when no row matches, like MongoDB arrays.
 *
 * A path into another collection, such as `categories.title` on a hasMany relationship, still
 * matches when any one related document matches, also like MongoDB. The path is resolved against
 * throwaway joins, so the outer query is left untouched.
 */
function comparesDocumentRows({
  adapter,
  aliasTable,
  fields,
  isBarePolymorphicPresence,
  locale,
  operator,
  parentIsLocalized,
  relationOrPath,
  tableName,
  val,
}: { isBarePolymorphicPresence?: boolean } & NegatedComparisonArgs): boolean {
  const path = relationOrPath.replace(/__/g, '.')

  const pathsByCollection = getLocalizedPaths({
    fields,
    incomingPath: path,
    locale,
    overrideAccess: true,
    parentIsLocalized,
    payload: adapter.payload,
  })

  if (pathsByCollection.length > 1) {
    return false
  }

  const pathJoins: BuildQueryJoinAliases = []

  const { columnName, columns, field, getNotNullColumnByValue, table } = getTableColumnFromPath({
    adapter,
    aliasTable,
    collectionPath: relationOrPath,
    fields,
    isBarePolymorphicPresence,
    joins: pathJoins,
    locale,
    parentIsLocalized,
    pathSegments: path.split('.'),
    selectFields: {},
    tableName,
    value: val,
  })

  // `relationTo` and `blockType` paths check that a row exists, whatever the operator.
  if (getNotNullColumnByValue || !pathJoins.some(({ fansOut }) => fansOut)) {
    return false
  }

  const sanitizedQueryValue = sanitizeQueryValue({
    adapter,
    columns,
    field,
    isUUID: table?.[columnName] instanceof PgUUID,
    operator,
    relationOrPath,
    val,
  })

  // A null `not_equals` checks that some row has a value, so it keeps comparing each row.
  return sanitizedQueryValue !== null && sanitizedQueryValue.value !== null
}

/**
 * Builds a negated operator on rows stored on the document as "no row matches", the way MongoDB
 * matches arrays.
 *
 * Applying the operator to each joined row would match a document when any one of its rows does
 * not match, which is almost every document with two or more rows, and would drop documents
 * with no rows at all. Instead, the positive operator, such as `equals` for `not_equals`, is built
 * against each row inside a correlated subquery, and the document matches when no row matches it.
 * So `not_like` checks each word like `like` does, and `not_in` treats `null` like `in` does.
 *
 * @example
 * ```ts
 * // Find posts without the tag "x"
 * const where = { 'tags.tag': { not_equals: 'x' } }
 * // NOT EXISTS (SELECT 1 FROM posts_tags WHERE posts_tags._parent_id = posts.id
 * //   AND posts_tags.tag = 'x')
 * ```
 */
function buildNoRowMatchesCondition({
  adapter,
  aliasTable,
  context,
  fields,
  locale,
  operator,
  parentIsLocalized,
  relationOrPath,
  tableName,
  val,
}: { context: QueryContext } & NegatedComparisonArgs): SQL {
  const { rows } = buildMatchingRows({
    adapter,
    aliasTable,
    context,
    fields,
    locale,
    parentIsLocalized,
    tableName,
    where: { [relationOrPath]: { [positiveOperatorByNegated[operator as Operator]!]: val } },
  })

  // `comparesDocumentRows` only lets through paths that reach rows, so there is always a subquery.
  return notExists(rows!)
}

/**
 * Resolves `where` against the rows its path reaches from the document the outer query is
 * considering, such as array rows or hasMany values.
 *
 * Returns the condition and, when the path reaches rows, a correlated subquery that selects the
 * matching rows. A path stored on the document itself reaches no rows, so only the condition is
 * returned.
 */
function buildMatchingRows({
  adapter,
  aliasTable,
  context,
  fields,
  locale,
  parentIsLocalized,
  tableName,
  where,
}: {
  adapter: DrizzleAdapter
  aliasTable?: Table
  context: QueryContext
  fields: FlattenedField[]
  locale?: string
  parentIsLocalized: boolean
  tableName: string
  where: Where
}): { condition: SQL | undefined; rows?: SQLWrapper } {
  const rowJoins: BuildQueryJoinAliases = []

  const condition = parseParams({
    adapter,
    aliasTable: getCorrelatedTable({ adapter, aliasTable, tableName }),
    context,
    fields,
    joins: rowJoins,
    locale,
    parentIsLocalized,
    selectFields: {},
    tableName,
    where,
  })

  if (rowJoins.length === 0) {
    return { condition }
  }

  return {
    condition,
    rows: buildRowsSubquery({ adapter, joins: rowJoins, where: condition }),
  }
}

/**
 * Returns the outer table for a correlated subquery to refer to. Relational queries alias the
 * outer table with its name, so a schema-qualified reference would not resolve inside the
 * subquery. Referring to it by its name works in both relational and plain queries.
 */
function getCorrelatedTable({
  adapter,
  aliasTable,
  tableName,
}: {
  adapter: DrizzleAdapter
  aliasTable?: Table
  tableName: string
}): Table {
  return aliasTable ?? aliasedTable(adapter.tables[tableName], tableName)
}

/**
 * Builds a subquery that selects the rows reached through `joins`, such as array rows or hasMany
 * values, that match `where`. The first join reaches the rows from the outer query, so its
 * condition correlates the subquery.
 */
function buildRowsSubquery({
  adapter,
  joins,
  where,
}: {
  adapter: DrizzleAdapter
  joins: BuildQueryJoinAliases
  where: SQL | undefined
}): SQLWrapper {
  const [rowsJoin, ...nestedJoins] = joins

  // `adapter.drizzle` is a union of the Postgres and SQLite clients, whose `select` signatures
  // are not compatible with each other.
  let rowsSubquery = (adapter.drizzle as any)
    .select({ value: sql`1` })
    .from(rowsJoin.table)
    .$dynamic()

  for (const join of nestedJoins) {
    // A left join would give an outer row without nested rows, such as an empty nested array, a
    // row of nulls, which `in: [null]` would match.
    const type = join.type ?? (join.fansOut ? 'innerJoin' : 'leftJoin')

    rowsSubquery = rowsSubquery[type](join.table, join.condition)
  }

  return rowsSubquery.where(and(rowsJoin.condition, where))
}

/**
 * Prefixes every field path in a join's nested `contains` query with the join field's path, so the
 * query can be resolved through the join's shared table alias.
 *
 * @example
 * ```ts
 * prefixJoinContainsWhere({ prefix: 'comments', where: { and: [{ text: { equals: 'hi' } }] } })
 * // => { and: [{ 'comments.text': { equals: 'hi' } }] }
 * ```
 */
function prefixJoinContainsWhere({ prefix, where }: { prefix: string; where: Where }): Where {
  const prefixedWhere: Where = {}

  for (const [key, value] of Object.entries(where)) {
    if (['and', 'or'].includes(key.toLowerCase()) && Array.isArray(value)) {
      prefixedWhere[key] = value.map((nestedWhere) =>
        prefixJoinContainsWhere({ prefix, where: nestedWhere }),
      )
    } else {
      prefixedWhere[`${prefix}.${key}`] = value
    }
  }

  return prefixedWhere
}

/**
 * Builds a SQL condition for an operator containing a nested has-many relationship query.
 *
 * `contains`: at least one related document matches.
 * `not_equals`: no related documents match.
 * `equals`: all related documents match; an empty relationship also matches.
 *
 * A normal dotted relationship query adds joins to the parent query. That cannot implement
 * the negative cases, because they must inspect all relationship rows before deciding whether to
 * include the parent. A correlated `EXISTS` subquery keeps that decision scoped to one parent.
 *
 * @example
 * ```ts
 * // Find burgers with no unhealthy ingredients.
 * const where = {
 *   ingredients: {
 *     not_equals: {
 *       isHealthy: { equals: false },
 *     },
 *   },
 * }
 * ```
 */
function buildHasManyRelationshipCondition({
  adapter,
  aliasTable,
  fields,
  locale,
  operator,
  parentIsLocalized,
  relationOrPath,
  tableName,
  where,
}: {
  adapter: DrizzleAdapter
  aliasTable?: Table
  fields: FlattenedField[]
  locale?: string
  operator: HasManyRelationshipOperator
  parentIsLocalized: boolean
  relationOrPath: string
  tableName: string
  where: Where
}): SQL {
  const relationshipFieldPath = relationOrPath.replace(/__/g, '.')

  if (!where || typeof where !== 'object' || Array.isArray(where)) {
    throw new QueryError([{ path: `${relationshipFieldPath}.${operator}` }])
  }

  const relationshipPath = resolveRelationshipPath({
    adapter,
    fields,
    locale,
    parentIsLocalized,
    path: relationshipFieldPath,
  })

  if (!relationshipPath) {
    throw new QueryError([{ path: `${relationshipFieldPath}.${operator}` }])
  }

  const relationshipField = relationshipPath.field

  if (!relationshipField.hasMany || typeof relationshipField.relationTo !== 'string') {
    throw new QueryError([{ path: `${relationshipFieldPath}.${operator}` }])
  }

  // Every related document matches an empty query, including when there are no related documents.
  if (operator === 'equals' && Object.keys(where).length === 0) {
    return sql`true`
  }

  const relationshipTableName = `${tableName}${adapter.relationshipsSuffix}`
  const relatedCollection = adapter.payload.collections[relationshipField.relationTo]
  const relatedTableName = adapter.tableNameMap.get(toSnakeCase(relatedCollection.config.slug))
  const relationshipLocale = relationshipPath.locale
  const { newAliasTable: relationshipTable } = getTableAlias({
    adapter,
    tableName: relationshipTableName,
  })
  const { newAliasTable: relatedTable } = getTableAlias({
    adapter,
    tableName: relatedTableName,
  })

  // Parse the nested `where` exactly like a normal query, but start from the related collection
  // and keep its joins inside the subquery.
  const nestedJoins: BuildQueryJoinAliases = []
  const relatedDocumentWhere =
    Object.keys(where).length > 0
      ? parseParams({
          adapter,
          aliasTable: relatedTable,
          context: { sort: undefined },
          fields: relatedCollection.config.flattenedFields,
          joins: nestedJoins,
          locale: relationshipLocale,
          parentIsLocalized: false,
          selectFields: {},
          tableName: relatedTableName,
          where,
        })
      : undefined

  // Correlate relationship rows back to the parent document currently being considered by the
  // outer query. The stored path distinguishes this field from other relationships on the parent.
  const outerTable = aliasTable ?? aliasedTable(adapter.tables[tableName], tableName)
  const relationshipRowConstraints: SQL[] = [
    eq(relationshipTable.parent, outerTable.id),
    relationshipPath.path.includes('%')
      ? like(relationshipTable.path, relationshipPath.path)
      : eq(relationshipTable.path, relationshipPath.path),
  ]

  if (relationshipLocale && relationshipLocale !== 'all' && relationshipPath.isLocalized) {
    relationshipRowConstraints.push(eq(relationshipTable.locale, relationshipLocale))
  }

  const relatedDocumentConstraints = [
    eq(relatedTable.id, relationshipTable[`${relationshipField.relationTo}ID`]),
  ]

  if (relatedDocumentWhere) {
    relatedDocumentConstraints.push(relatedDocumentWhere)
  }

  let relatedDocumentSubquery = (adapter.drizzle as any)
    .select({ id: relatedTable.id })
    .from(relatedTable)
    .$dynamic()

  for (const join of nestedJoins) {
    relatedDocumentSubquery = relatedDocumentSubquery[join.type ?? 'leftJoin'](
      join.table,
      join.condition,
    )
  }

  relatedDocumentSubquery = relatedDocumentSubquery.where(and(...relatedDocumentConstraints))

  const buildRelationshipRowsSubquery = (relatedDocumentCheck: SQL) =>
    (adapter.drizzle as any)
      .select({ id: relationshipTable.parent })
      .from(relationshipTable)
      .where(and(...relationshipRowConstraints, relatedDocumentCheck))

  switch (operator) {
    case 'contains':
      return exists(buildRelationshipRowsSubquery(exists(relatedDocumentSubquery)))

    case 'equals': {
      const readConstraint = getNestedRelationshipReadConstraint(where)

      if (readConstraint) {
        // Related documents the caller cannot read must not affect the result: only a readable
        // related document that fails the query excludes the parent.
        const readableRelatedDocumentSubquery = buildReadableRelatedDocumentSubquery({
          adapter,
          locale: relationshipLocale,
          readConstraint,
          relatedCollection,
          relatedTableName,
          relationshipTable,
          relationTo: relationshipField.relationTo,
        })

        return notExists(
          buildRelationshipRowsSubquery(
            and(exists(readableRelatedDocumentSubquery), notExists(relatedDocumentSubquery))!,
          ),
        )
      }

      // All related documents match when no relationship row points to one that fails.
      return notExists(buildRelationshipRowsSubquery(notExists(relatedDocumentSubquery)))
    }

    case 'not_equals':
      return notExists(buildRelationshipRowsSubquery(exists(relatedDocumentSubquery)))
  }
}

/**
 * Builds a subquery that finds the related document a relationship row points to, if the caller
 * can read it. It uses its own table alias and joins so it can sit beside the main related
 * document subquery.
 */
function buildReadableRelatedDocumentSubquery({
  adapter,
  locale,
  readConstraint,
  relatedCollection,
  relatedTableName,
  relationshipTable,
  relationTo,
}: {
  adapter: DrizzleAdapter
  locale?: string
  readConstraint: Where
  relatedCollection: Collection
  relatedTableName: string
  relationshipTable: Table
  relationTo: string
}) {
  const { newAliasTable: readableRelatedTable } = getTableAlias({
    adapter,
    tableName: relatedTableName,
  })
  const readableJoins: BuildQueryJoinAliases = []
  const readableWhere = parseParams({
    adapter,
    aliasTable: readableRelatedTable,
    context: { sort: undefined },
    fields: relatedCollection.config.flattenedFields,
    joins: readableJoins,
    locale,
    parentIsLocalized: false,
    selectFields: {},
    tableName: relatedTableName,
    where: readConstraint,
  })

  let readableSubquery = (adapter.drizzle as any)
    .select({ id: readableRelatedTable.id })
    .from(readableRelatedTable)
    .$dynamic()

  for (const join of readableJoins) {
    readableSubquery = readableSubquery[join.type ?? 'leftJoin'](join.table, join.condition)
  }

  return readableSubquery.where(
    and(
      eq(readableRelatedTable.id, (relationshipTable as any)[`${relationTo}ID`]),
      ...(readableWhere ? [readableWhere] : []),
    ),
  )
}

/**
 * Builds the `all` operator: the document must hold every value given.
 *
 * A path stored as rows, such as a hasMany field or an array, gets a correlated `EXISTS` for each
 * value, since one row can only ever equal one of the values. A path stored once on the document
 * comes down to an `AND` of `equals`, which only matches when one distinct value is given, like
 * MongoDB's `$all` on a non-array field.
 *
 * A path into related or joined documents, such as `categories.tags`, is resolved inside that
 * collection, so one related document must hold every value, like MongoDB.
 *
 * @example
 * ```ts
 * // Find posts tagged both "news" and "sports"
 * const where = { tags: { all: ['news', 'sports'] } }
 * // EXISTS (SELECT 1 FROM posts_texts WHERE posts_texts.parent_id = posts.id
 * //   AND posts_texts.path LIKE 'tags' AND posts_texts.text = 'news')
 * // AND EXISTS (... AND posts_texts.text = 'sports')
 * ```
 */
function buildAllCondition({
  adapter,
  aliasTable,
  context,
  fields,
  joins,
  locale,
  parentIsLocalized,
  parentQueryPath,
  relationOrPath,
  tableName,
  value,
}: {
  adapter: DrizzleAdapter
  aliasTable?: Table
  context: QueryContext
  fields: FlattenedField[]
  joins: BuildQueryJoinAliases
  locale?: string
  parentIsLocalized: boolean
  parentQueryPath?: string
  relationOrPath: string
  tableName: string
  value: unknown
}): SQL {
  const path = relationOrPath.replace(/__/g, '.')

  const values =
    typeof value === 'string'
      ? createArrayFromCommaDelineated(value)
      : typeof value === 'number'
        ? [value]
        : value

  if (!Array.isArray(values)) {
    throw new QueryError([{ path: `${path}.all` }])
  }

  // MongoDB's `$all` matches no documents when given an empty list.
  if (values.length === 0) {
    return sql`false`
  }

  // `null` is not a value a document can hold. A path without a value is queried with
  // `equals: null` or `exists: false` instead.
  if (values.some((item) => item === null)) {
    throw new QueryError([{ path: `${path}.all` }])
  }

  const relatedDocumentsPath = splitPathAtRelationship({
    adapter,
    fields,
    locale,
    parentIsLocalized,
    path,
  })

  if (relatedDocumentsPath?.isJoin) {
    return buildJoinedDocumentsAllCondition({
      ...relatedDocumentsPath,
      adapter,
      aliasTable,
      context,
      fields,
      joins,
      locale,
      parentIsLocalized,
      parentQueryPath,
      tableName,
      values,
    })
  }

  if (relatedDocumentsPath) {
    return buildRelatedDocumentsAllCondition({
      ...relatedDocumentsPath,
      adapter,
      aliasTable,
      context,
      fields,
      locale,
      parentIsLocalized,
      tableName,
      values,
    })
  }

  const valueConditions = values.map((item) => {
    // A value the path cannot hold, such as an invalid number or ID, is held by no document.
    // Otherwise it would be compared as `NULL`, or rejected by Postgres for a UUID column.
    if (
      !canHoldValue({
        adapter,
        aliasTable,
        fields,
        locale,
        parentIsLocalized,
        relationOrPath,
        tableName,
        value: item,
      })
    ) {
      return sql`false`
    }

    const { condition, rows } = buildMatchingRows({
      adapter,
      aliasTable,
      context,
      fields,
      locale,
      parentIsLocalized,
      tableName,
      where: { [relationOrPath]: { equals: item } },
    })

    // A value that cannot be queried, such as an invalid ID, is held by no document.
    if (!condition) {
      return sql`false`
    }

    return rows ? exists(rows) : condition
  })

  return and(...valueConditions)
}

/**
 * Returns whether the path can hold `value`. `equals` turns a value its column cannot hold, such as
 * `'abc'` for a number, into `NULL`, and Postgres rejects a string that is not a UUID for a UUID
 * column.
 */
function canHoldValue({
  adapter,
  aliasTable,
  fields,
  locale,
  parentIsLocalized,
  relationOrPath,
  tableName,
  value,
}: {
  adapter: DrizzleAdapter
  aliasTable?: Table
  fields: FlattenedField[]
  locale?: string
  parentIsLocalized: boolean
  relationOrPath: string
  tableName: string
  value: unknown
}): boolean {
  const { columnName, columns, field, getNotNullColumnByValue, table } = getTableColumnFromPath({
    adapter,
    aliasTable: getCorrelatedTable({ adapter, aliasTable, tableName }),
    collectionPath: relationOrPath,
    fields,
    // Throwaway joins: this only reads how the path's column compares the value.
    joins: [],
    locale,
    parentIsLocalized,
    pathSegments: relationOrPath.replace(/__/g, '.').split('.'),
    selectFields: {},
    tableName,
    value,
  })

  // `relationTo` and `blockType` paths check that a row exists rather than compare a value.
  if (getNotNullColumnByValue) {
    return true
  }

  // A polymorphic relationship stores each related collection's IDs in its own column, with its
  // own ID type.
  if (columns) {
    return columns.some(({ idType }) => {
      if (idType === 'number') {
        return !Number.isNaN(Number(value))
      }

      if (idType === 'uuid') {
        return typeof value === 'string' && uuidValidate(value)
      }

      return true
    })
  }

  const isUUID = table?.[columnName] instanceof PgUUID

  const sanitizedQueryValue = sanitizeQueryValue({
    adapter,
    columns,
    field,
    isUUID,
    operator: 'equals',
    relationOrPath,
    val: value,
  })

  return !(
    sanitizedQueryValue === null ||
    sanitizedQueryValue.value === null ||
    sanitizedQueryValue.value === undefined ||
    Number.isNaN(sanitizedQueryValue.value) ||
    // The sanitizer only checks strings, so a number would still reach a UUID column.
    (isUUID &&
      !(typeof sanitizedQueryValue.value === 'string' && uuidValidate(sanitizedQueryValue.value)))
  )
}

/**
 * Splits a path that continues past a relationship or join field, such as `categories.title`,
 * into that field's path and the path inside the related collection. Polymorphic relationships
 * and joins can only be queried by their own `value` and `relationTo`, so their paths are not
 * split.
 *
 * @example `categories.title` becomes `{ relationshipPath: 'categories', relatedPath: 'title' }`.
 */
function splitPathAtRelationship({
  adapter,
  fields,
  locale,
  parentIsLocalized,
  path,
}: {
  adapter: DrizzleAdapter
  fields: FlattenedField[]
  locale?: string
  parentIsLocalized: boolean
  path: string
}):
  | {
      isJoin: boolean
      joinLocale?: string
      relatedLocale?: string
      relatedPath: string
      relationshipPath: string
      relationTo: string
    }
  | undefined {
  const localeCodes = adapter.payload.config.localization
    ? adapter.payload.config.localization.localeCodes
    : []
  const segments = path.split('.')

  for (let i = 1; i < segments.length; i++) {
    const joinField = getFieldByPath({ fields, path: segments.slice(0, i).join('.') })?.field

    if (joinField?.type === 'join') {
      if (Array.isArray(joinField.collection)) {
        return undefined
      }

      // An explicit locale segment, such as `posts.es.title` through a localized `on` field,
      // belongs to the join, and the joined documents are read in that locale.
      const hasExplicitLocale =
        localeCodes.includes(segments[i]) &&
        !getFieldByPath({
          fields: adapter.payload.collections[joinField.collection].config.flattenedFields,
          path: segments[i],
        })
      const relatedPathStart = hasExplicitLocale ? i + 1 : i

      if (relatedPathStart >= segments.length) {
        return undefined
      }

      return {
        isJoin: true,
        joinLocale: hasExplicitLocale ? segments[i] : undefined,
        relatedPath: segments.slice(relatedPathStart).join('.'),
        relationshipPath: segments.slice(0, i).join('.'),
        relationTo: joinField.collection,
      }
    }

    const relationship = resolveRelationshipPath({
      adapter,
      fields,
      locale,
      parentIsLocalized,
      path: segments.slice(0, i).join('.'),
    })

    if (!relationship) {
      continue
    }

    if (typeof relationship.field.relationTo !== 'string') {
      return undefined
    }

    // An explicit locale segment, such as `categories.es.title`, belongs to the relationship. The
    // related document is read in that locale, or in one chosen earlier in the path, such as in
    // `items.es.category.title`, as any other path through it is.
    const hasExplicitLocale = relationship.isLocalized && localeCodes.includes(segments[i])
    const relatedPathStart = hasExplicitLocale ? i + 1 : i

    if (relatedPathStart >= segments.length) {
      return undefined
    }

    return {
      isJoin: false,
      relatedLocale: hasExplicitLocale ? segments[i] : relationship.locale,
      relatedPath: segments.slice(relatedPathStart).join('.'),
      relationshipPath: segments.slice(0, relatedPathStart).join('.'),
      relationTo: relationship.field.relationTo,
    }
  }

  return undefined
}

/**
 * Builds the `all` operator on a path into related documents, such as `categories.title`, the
 * way MongoDB resolves it: first find the related documents that hold every value, then match
 * documents whose relationship points to one of them.
 *
 * @example
 * ```ts
 * // Find posts with a category tagged both "news" and "sports"
 * const where = { 'categories.tags': { all: ['news', 'sports'] } }
 * // EXISTS (SELECT 1 FROM posts_rels WHERE posts_rels.parent_id = posts.id
 * //   AND posts_rels.categories_id IN (SELECT id FROM categories WHERE <tags all values>))
 * ```
 */
function buildRelatedDocumentsAllCondition({
  adapter,
  aliasTable,
  context,
  fields,
  locale,
  parentIsLocalized,
  relatedLocale,
  relatedPath,
  relationshipPath,
  relationTo,
  tableName,
  values,
}: {
  adapter: DrizzleAdapter
  aliasTable?: Table
  context: QueryContext
  fields: FlattenedField[]
  locale?: string
  parentIsLocalized: boolean
  relatedLocale?: string
  relatedPath: string
  relationshipPath: string
  relationTo: string
  tableName: string
  values: unknown[]
}): SQL {
  const outerTable = getCorrelatedTable({ adapter, aliasTable, tableName })
  const relationshipJoins: BuildQueryJoinAliases = []

  const { columnName, table } = getTableColumnFromPath({
    adapter,
    aliasTable: outerTable,
    collectionPath: relationshipPath,
    fields,
    joins: relationshipJoins,
    locale,
    parentIsLocalized,
    pathSegments: relationshipPath.split('.'),
    selectFields: {},
    tableName,
    value: undefined,
  })

  const relationshipColumn =
    tableName === getNameFromDrizzleTable(table) ? outerTable[columnName] : table[columnName]

  const relatedCollection = adapter.payload.collections[relationTo]
  const relatedTableName = adapter.tableNameMap.get(toSnakeCase(relatedCollection.config.slug))
  const { newAliasTable: relatedTable } = getTableAlias({
    adapter,
    tableName: relatedTableName,
  })

  // Joins the related collection needs, such as through one of its own join fields, belong to
  // this subquery.
  const relatedJoins: BuildQueryJoinAliases = []
  const relatedCondition = buildAllCondition({
    adapter,
    aliasTable: relatedTable,
    context,
    fields: relatedCollection.config.flattenedFields,
    joins: relatedJoins,
    locale: relatedLocale ?? locale,
    // A relationship jumps to a different collection, so localization does not carry over
    parentIsLocalized: false,
    relationOrPath: relatedPath,
    tableName: relatedTableName,
    value: values,
  })

  // `adapter.drizzle` is a union of the Postgres and SQLite clients, whose `select` signatures
  // are not compatible with each other.
  let relatedDocuments = (adapter.drizzle as any)
    .select({ id: relatedTable.id })
    .from(relatedTable)
    .$dynamic()

  for (const join of relatedJoins) {
    relatedDocuments = relatedDocuments[join.type ?? 'leftJoin'](join.table, join.condition)
  }

  const condition = inArray(relationshipColumn, relatedDocuments.where(relatedCondition))

  if (relationshipJoins.length === 0) {
    return condition
  }

  return exists(buildRowsSubquery({ adapter, joins: relationshipJoins, where: condition }))
}

/**
 * Builds the `all` operator on a path into joined documents, such as `comments.tags`, so that one
 * joined document must hold every value, like MongoDB.
 *
 * The joined documents are reached through the outer query's joins, the same way any other
 * condition on the join is, so a nested `all` in a join's `contains` query tests the same joined
 * document as the conditions beside it.
 *
 * @example
 * ```ts
 * // Find posts with a comment tagged both "news" and "sports"
 * const where = { 'comments.tags': { all: ['news', 'sports'] } }
 * // ... LEFT JOIN comments ON comments.post_id = posts.id
 * // WHERE <tags all values on that comment>
 * ```
 */
function buildJoinedDocumentsAllCondition({
  adapter,
  aliasTable,
  context,
  fields,
  joinLocale,
  joins,
  locale,
  parentIsLocalized,
  parentQueryPath,
  relatedPath,
  relationshipPath,
  relationTo,
  tableName,
  values,
}: {
  adapter: DrizzleAdapter
  aliasTable?: Table
  context: QueryContext
  fields: FlattenedField[]
  joinLocale?: string
  joins: BuildQueryJoinAliases
  locale?: string
  parentIsLocalized: boolean
  parentQueryPath?: string
  relatedPath: string
  relationshipPath: string
  relationTo: string
  tableName: string
  values: unknown[]
}): SQL {
  const joinPath = joinLocale ? `${relationshipPath}.${joinLocale}` : relationshipPath

  // Nested joins share the outer join list, so both resolution and lookup need the full path.
  const queryPath = parentQueryPath ? `${parentQueryPath}.${joinPath}` : joinPath

  // Resolve the whole path against a copy of the outer joins, which reuses a join that a sibling
  // condition already added, then keep only the joins that reach the joined documents.
  const pathJoins = [...joins]

  getTableColumnFromPath({
    adapter,
    aliasTable,
    collectionPath: `${joinPath}.${relatedPath}`,
    fields,
    joins: pathJoins,
    locale,
    parentIsLocalized,
    parentQueryPath,
    pathSegments: `${joinPath}.${relatedPath}`.split('.'),
    selectFields: {},
    tableName,
    value: undefined,
  })

  const joinedDocumentsIndex = pathJoins.findIndex((join) => join.queryPath === queryPath)

  // The `id` of a join through a hasMany `on` field is read off the relationship rows, without
  // reaching the joined documents. `equals` or `in` query it instead.
  if (joinedDocumentsIndex === -1) {
    throw new QueryError([{ path: `${relationshipPath}.${relatedPath}.all` }])
  }

  for (const join of pathJoins.slice(joins.length, joinedDocumentsIndex + 1)) {
    joins.push(join)
  }

  const joinedCollection = adapter.payload.collections[relationTo]

  return buildAllCondition({
    adapter,
    aliasTable: pathJoins[joinedDocumentsIndex].table,
    context,
    fields: joinedCollection.config.flattenedFields,
    joins,
    locale: joinLocale ?? locale,
    // A join reads from a different collection, so localization does not carry over
    parentIsLocalized: false,
    parentQueryPath: queryPath,
    relationOrPath: relatedPath,
    tableName: adapter.tableNameMap.get(toSnakeCase(joinedCollection.config.slug)),
    value: values,
  })
}
