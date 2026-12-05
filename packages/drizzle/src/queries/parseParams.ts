import type { SQL, Table } from 'drizzle-orm'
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

import type { DrizzleAdapter, GenericColumn } from '../types.js'
import type { BuildQueryJoinAliases } from './buildQuery.js'
import type { DrizzleResolvedOperator } from './operatorMap.js'

import { escapeSQLValue } from '../utilities/escapeSQLValue.js'
import { getNameFromDrizzleTable } from '../utilities/getNameFromDrizzleTable.js'
import { isValidStringID } from '../utilities/isValidStringID.js'
import { DistinctSymbol, isRawConstraint } from '../utilities/rawConstraint.js'
import { buildAndOrConditions } from './buildAndOrConditions.js'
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
            result = conditionOperator(...builtConditions)
          }
        } else {
          // It's a path - and there can be multiple comparisons on a single path.
          // For example - title like 'test' and title not equal to 'tester'
          // So we need to loop on keys again here to handle each operator independently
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
                    path: relationOrPath.replace(/__/g, '.'),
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
                      path: relationOrPath.replace(/__/g, '.'),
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

                if (
                  positiveOperatorByNegated[operator as Operator] &&
                  comparesDocumentRows({
                    adapter,
                    aliasTable,
                    fields,
                    locale,
                    operator,
                    parentIsLocalized,
                    relationOrPath,
                    tableName,
                    val,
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
                  const constraint = buildAllCondition({
                    adapter,
                    aliasTable,
                    context,
                    fields,
                    locale,
                    parentIsLocalized,
                    relationOrPath,
                    tableName,
                    value: val,
                  })

                  if (constraint) {
                    constraints.push(constraint)
                  }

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
                  joins,
                  locale,
                  parentIsLocalized,
                  pathSegments: relationOrPath.replace(/__/g, '.').split('.'),
                  selectFields,
                  selectLocale,
                  tableName,
                  value: val,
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
    if (result) {
      result = and(result, ...constraints)
    } else {
      result = and(...constraints)
    }
  }
  if (constraints.length === 1 && !result) {
    ;[result] = constraints
  }

  return result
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
  locale,
  operator,
  parentIsLocalized,
  relationOrPath,
  tableName,
  val,
}: NegatedComparisonArgs): boolean {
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
  const rowJoins: BuildQueryJoinAliases = []

  const rowConstraint = parseParams({
    adapter,
    // Correlate to the outer table by its name. Relational queries alias it with its name, so a
    // schema-qualified reference would not resolve inside the subquery.
    aliasTable: aliasTable ?? aliasedTable(adapter.tables[tableName], tableName),
    context,
    fields,
    joins: rowJoins,
    locale,
    parentIsLocalized,
    selectFields: {},
    tableName,
    where: { [relationOrPath]: { [positiveOperatorByNegated[operator as Operator]!]: val } },
  })

  // The first join reaches the rows from the outer query, so its condition correlates the subquery.
  const [rowsJoin, ...nestedJoins] = rowJoins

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

  return notExists(rowsSubquery.where(and(rowsJoin.condition, rowConstraint)))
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
 * Builds a SQL condition for the `all` operator, which matches documents that hold every value
 * provided.
 *
 * A has-many field stores each of its values as a separate row in a child table, so the values
 * cannot be compared against the single joined column a normal query produces - one row can only
 * ever equal one of them. Each value instead gets its own correlated `EXISTS` subquery, and the
 * subqueries are combined with `AND`.
 *
 * On a field that stores one value per document this collapses to an `AND` of `equals`, which
 * matches only when a single distinct value was queried - the same result MongoDB's `$all`
 * produces for a non-array field.
 *
 * @example
 * ```ts
 * // Find posts tagged both 'news' and 'sports'.
 * const where = {
 *   tags: {
 *     all: ['news', 'sports'],
 *   },
 * }
 * ```
 */
function buildAllCondition({
  adapter,
  aliasTable,
  context,
  fields,
  locale,
  parentIsLocalized,
  relationOrPath,
  tableName,
  value,
}: {
  adapter: DrizzleAdapter
  aliasTable?: Table
  context: QueryContext
  fields: FlattenedField[]
  locale?: string
  parentIsLocalized: boolean
  relationOrPath: string
  tableName: string
  value: unknown
}): SQL | undefined {
  const values =
    typeof value === 'string'
      ? createArrayFromCommaDelineated(value)
      : typeof value === 'number'
        ? [value]
        : value

  if (!Array.isArray(values)) {
    return undefined
  }

  // MongoDB's `$all` matches no documents when given an empty list.
  if (values.length === 0) {
    return sql`false`
  }

  const conditions: SQL[] = []

  for (const item of values) {
    // Each value is resolved as its own `equals` query so that field-specific handling -
    // polymorphic relationships, localization, value sanitization - stays in one place. The joins
    // it needs are collected separately from the outer query's, because they belong to this
    // value's subquery alone.
    const valueJoins: BuildQueryJoinAliases = []

    const condition = parseParams({
      adapter,
      aliasTable,
      context,
      fields,
      joins: valueJoins,
      locale,
      parentIsLocalized,
      selectFields: {},
      tableName,
      where: { [relationOrPath]: { equals: item } },
    })

    if (!condition) {
      continue
    }

    if (valueJoins.length === 0) {
      conditions.push(condition)
      continue
    }

    // The first join is the one correlating the child rows back to the document the outer query
    // is considering; any remaining joins chain off it inside the subquery.
    const [rootJoin, ...chainedJoins] = valueJoins
    const rootTable = rootJoin.table as PgTableWithColumns<any>

    let subquery = (adapter.drizzle as any).select({ id: rootTable.id }).from(rootTable).$dynamic()

    for (const join of chainedJoins) {
      subquery = subquery[join.type ?? 'leftJoin'](join.table, join.condition)
    }

    subquery = subquery.where(and(rootJoin.condition, condition))

    conditions.push(exists(subquery))
  }

  if (conditions.length === 0) {
    return undefined
  }

  return and(...conditions)
}
