import type { FindArgs, FlattenedField, TypeWithID } from 'payload'

import { and, asc, desc, inArray, max, min, sql } from 'drizzle-orm'

import type { DrizzleAdapter } from '../types.js'

import { buildBranchVisibility } from '../queries/buildBranchVisibility.js'
import { buildQuery } from '../queries/buildQuery.js'
import { selectDistinct } from '../queries/selectDistinct.js'
import { transform } from '../transform/read/index.js'
import { getNameFromDrizzleTable } from '../utilities/getNameFromDrizzleTable.js'
import { getTransaction } from '../utilities/getTransaction.js'
import { buildFindManyArgs } from './buildFindManyArgs.js'

type Args = {
  adapter: DrizzleAdapter
  branchVisibility?: {
    branch: string
    collectionSlug: string
    mode?: 'documents' | 'history'
  }
  collectionSlug?: string
  fields: FlattenedField[]
  tableName: string
  versions?: boolean
} & Omit<FindArgs, 'collection'>

export const findMany = async function find({
  adapter,
  branchVisibility,
  collectionSlug,
  draftsEnabled,
  fields,
  joins: joinQuery,
  limit: limitArg,
  locale,
  page = 1,
  pagination,
  req,
  select,
  sort,
  tableName,
  versions,
  where: whereArg,
}: Args) {
  let limit = limitArg
  let totalDocs: number
  let totalPages: number
  let hasPrevPage: boolean
  let hasNextPage: boolean
  let pagingCounter: number
  const offset = (page - 1) * limit

  if (limit === 0) {
    pagination = false
    limit = undefined
  }

  const {
    joins,
    orderBy,
    selectFields,
    where: queryWhere,
  } = buildQuery({
    adapter,
    fields,
    locale,
    req,
    sort,
    tableName,
    where: whereArg,
  })
  const table = adapter.tables[tableName]
  const branchVisibilityWhere = branchVisibility
    ? buildBranchVisibility({
        adapter,
        branch: branchVisibility.branch,
        canonicalIDExpression: versions
          ? sql`COALESCE(${table._branchParent}, ${table.parent})`
          : undefined,
        collectionSlug: branchVisibility.collectionSlug,
        mode: branchVisibility.mode,
        table,
      })
    : undefined
  const where = branchVisibilityWhere ? and(queryWhere, branchVisibilityWhere) : queryWhere

  const orderedIDMap: Record<number | string, number> = {}
  let orderedIDs: (number | string)[]

  const findManyArgs = buildFindManyArgs({
    adapter,
    collectionSlug,
    depth: 0,
    draftsEnabled,
    fields,
    joinQuery,
    joins,
    locale,
    req,
    select,
    tableName,
    versions,
  })

  if (orderBy) {
    for (const key in selectFields) {
      const column = selectFields[key]
      if (!column || column.primary) {
        continue
      }

      if (
        !orderBy.some(
          (col) =>
            col.column.name === column.name &&
            getNameFromDrizzleTable(col.column.table) === getNameFromDrizzleTable(column.table),
        )
      ) {
        delete selectFields[key]
      }
    }
  }

  const db = await getTransaction(adapter, req)

  const oneToManyJoinedTableNames = new Set(
    joins.filter((j) => j.isOneToMany).map((j) => getNameFromDrizzleTable(j.table)),
  )

  const hasSortOnOneToMany =
    oneToManyJoinedTableNames.size > 0 &&
    orderBy?.some(({ column }) =>
      oneToManyJoinedTableNames.has(getNameFromDrizzleTable(column.table)),
    )

  let selectDistinctResult: { id: number | string }[] | undefined

  // avoid duplicate results by using a group query instead of select distinct when there is a sort on a one-to-many joined table
  if (hasSortOnOneToMany) {
    const mainTable = adapter.tables[tableName]
    let groupQuery = (db as any).select({ id: mainTable.id }).from(mainTable).$dynamic()

    if (where) {
      groupQuery = groupQuery.where(where)
    }

    joins.forEach(({ type, condition, table }) => {
      groupQuery = groupQuery[type ?? 'leftJoin'](table, condition)
    })

    groupQuery = groupQuery.groupBy(mainTable.id)

    groupQuery = groupQuery.orderBy(() =>
      orderBy.map(({ column, order }) => {
        if (oneToManyJoinedTableNames.has(getNameFromDrizzleTable(column.table))) {
          return order === asc ? asc(min(column)) : desc(max(column))
        }
        return order(column)
      }),
    )

    selectDistinctResult = await groupQuery.offset(offset).limit(limit)
  } else {
    selectDistinctResult = await selectDistinct({
      adapter,
      db,
      joins,
      query: ({ query }) => {
        if (orderBy) {
          query = query.orderBy(() => orderBy.map(({ column, order }) => order(column)))
        }
        return query.offset(offset).limit(limit)
      },
      selectFields,
      tableName,
      where,
    })
  }

  if (selectDistinctResult) {
    if (selectDistinctResult.length === 0) {
      return {
        docs: [],
        hasNextPage: false,
        hasPrevPage: false,
        limit,
        nextPage: null,
        page: 1,
        pagingCounter: 0,
        prevPage: null,
        totalDocs: 0,
        totalPages: 0,
      }
    } else {
      // set the id in an object for sorting later
      selectDistinctResult.forEach(({ id }, i) => {
        orderedIDMap[id] = i
      })
      orderedIDs = Object.keys(orderedIDMap)
      findManyArgs.where = adapter.operators.in(adapter.tables[tableName].id, orderedIDs)
    }
  } else {
    findManyArgs.limit = limit
    findManyArgs.offset = offset
    findManyArgs.orderBy = () => orderBy.map(({ column, order }) => order(column))

    if (where) {
      findManyArgs.where = where
    }
  }

  const findPromise = db.query[tableName].findMany(findManyArgs)

  if (pagination !== false && (orderedIDs ? orderedIDs?.length <= limit : true)) {
    totalDocs = await adapter.countDistinct({
      db,
      joins,
      tableName,
      where,
    })

    totalPages = typeof limit === 'number' && limit !== 0 ? Math.ceil(totalDocs / limit) : 1
    hasPrevPage = page > 1
    hasNextPage = totalPages > page
    pagingCounter = (page - 1) * limit + 1
  }

  const rawDocs = await findPromise
  // sort rawDocs from selectQuery
  if (Object.keys(orderedIDMap).length > 0) {
    rawDocs.sort((a, b) => orderedIDMap[a.id] - orderedIDMap[b.id])
  }

  if (pagination === false || !totalDocs) {
    totalDocs = rawDocs.length
    totalPages = 1
    pagingCounter = 1
    hasPrevPage = false
    hasNextPage = false
  }

  const docs = rawDocs.map((data: TypeWithID) => {
    return transform({
      adapter,
      config: adapter.payload.config,
      data,
      fields,
      joinQuery,
      tableName,
    })
  })

  return {
    docs,
    hasNextPage,
    hasPrevPage,
    limit: limitArg,
    nextPage: hasNextPage ? page + 1 : null,
    page,
    pagingCounter,
    prevPage: hasPrevPage ? page - 1 : null,
    totalDocs,
    totalPages,
  }
}
