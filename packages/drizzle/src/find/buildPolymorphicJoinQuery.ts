import type { SQL } from 'drizzle-orm'
import type { LibSQLDatabase } from 'drizzle-orm/libsql'
import type { SQLiteSelect } from 'drizzle-orm/sqlite-core'
import type { FlattenedJoinField, PayloadRequest, Where } from 'payload'

import { and, asc, count, desc, eq, getTableName, sql } from 'drizzle-orm'
import {
  buildVersionCollectionFields,
  combineQueries,
  getBranchPredicateSync,
  getFieldByPath,
  resolveBranchReadState,
} from 'payload'
import { hasDraftsEnabled } from 'payload/shared'
import toSnakeCase from 'to-snake-case'

import type { BuildQueryJoinAliases } from '../queries/buildQuery.js'
import type { DrizzleAdapter, GenericTable } from '../types.js'
import type { PolymorphicJoinWherePlan } from './createPolymorphicJoinWherePlan.js'

import { buildBranchVisibility } from '../queries/buildBranchVisibility.js'
import { getTableColumnFromPath } from '../queries/getTableColumnFromPath.js'
import { resolveRelationshipPath } from '../queries/resolveRelationshipPath.js'
import { jsonAggBuildObject } from '../utilities/json.js'
import { buildPolymorphicJoinWhere } from './buildPolymorphicJoinWhere.js'
import { createPolymorphicJoinWherePlan } from './createPolymorphicJoinWherePlan.js'

type BuildPolymorphicJoinQueryArgs = {
  adapter: DrizzleAdapter
  currentTableName: string
  draftsEnabled?: boolean
  field: FlattenedJoinField
  limit: number
  locale?: string
  page?: number
  pageSize?: number
  parentCollectionSlug?: string
  path: string
  req?: Partial<PayloadRequest>
  shouldCount: boolean
  sort?: string | string[]
  versions?: boolean
  where?: Where
}

type PolymorphicJoinQuery = {
  columnName: string
  count?: SQL.Aliased
  documents: SQL.Aliased
}

/**
 * Builds the correlated document and optional count projections for a join that targets multiple
 * collections. Every collection branch exposes the same `id`, parent, `relationTo`, and sort
 * columns before the branches are combined. A missing sort field resolves to SQL NULL so targets
 * with different schemas can still share one ordered union.
 *
 * `field.collection` must contain at least one configured collection. Each mapped table must have
 * an `id` column and either a direct relationship column or a matching relationship table. The
 * supplied `limit` can include a look-ahead row. `pageSize` controls the offset.
 *
 * @returns The stable projection name, the document projection, and the count projection when
 * `shouldCount` is true.
 * @throws If the join definition, target collection, mapped table, required columns, or sort shape
 * cannot be represented by the polymorphic query.
 */
export const buildPolymorphicJoinQuery = ({
  adapter,
  currentTableName,
  draftsEnabled,
  field,
  limit,
  locale,
  page,
  pageSize = limit,
  parentCollectionSlug,
  path,
  req,
  shouldCount,
  sort,
  versions,
  where,
}: BuildPolymorphicJoinQueryArgs): PolymorphicJoinQuery => {
  if (!Array.isArray(field.collection)) {
    throw new Error('A polymorphic join requires a collection array')
  }

  if (field.collection.length === 0) {
    throw new Error('A polymorphic join requires at least one collection')
  }

  if (Array.isArray(sort)) {
    throw new Error('Polymorphic joins do not support multiple sort fields')
  }

  const collections = field.collection
  const columnName = `${path.replaceAll('.', '_')}${field.name}`
  const db = adapter.drizzle as LibSQLDatabase
  const collectionTables = collections.map((collection) => {
    const target = adapter.payload.collections[collection]

    if (!target) {
      throw new Error(`Unknown polymorphic join collection "${collection}"`)
    }

    // A join can mix draft-enabled targets with targets that only have live rows.
    const shouldUseVersionTable = Boolean(
      (versions || draftsEnabled) && hasDraftsEnabled(target.config),
    )
    const tableName = adapter.tableNameMap.get(
      shouldUseVersionTable
        ? `_${toSnakeCase(collection)}${adapter.versionsSuffix}`
        : toSnakeCase(collection),
    )
    const table = tableName ? (adapter.tables[tableName] as GenericTable | undefined) : undefined

    if (!table) {
      throw new Error(`Polymorphic join collection "${collection}" has no database table`)
    }

    if (!table['id']) {
      throw new Error(`Polymorphic join collection "${collection}" has no "id" column`)
    }

    const fields = shouldUseVersionTable
      ? buildVersionCollectionFields(adapter.payload.config, target.config, true)
      : target.config.flattenedFields
    // Version rows nest configured fields under `version`, including relationship and upload fields.
    const relationshipFieldPath = shouldUseVersionTable ? `version.${field.on}` : field.on
    const relationshipField = getFieldByPath({ fields, path: relationshipFieldPath })?.field
    const isRelationshipOrUpload =
      relationshipField?.type === 'relationship' || relationshipField?.type === 'upload'

    if (isRelationshipOrUpload && Array.isArray(relationshipField.relationTo)) {
      throw new Error(
        `Polymorphic join collection "${collection}" does not support relationTo arrays at "${field.on}"`,
      )
    }

    const relationshipPath = isRelationshipOrUpload
      ? resolveRelationshipPath({
          adapter,
          fields,
          locale,
          parentIsLocalized: false,
          path: relationshipFieldPath,
        })
      : null

    if (isRelationshipOrUpload && relationshipField.hasMany) {
      const relationshipTable = adapter.tables[`${tableName}${adapter.relationshipsSuffix}`]
      const parentColumn = relationshipTable?.[`${relationshipField.relationTo}ID`]

      if (
        !relationshipTable ||
        !relationshipPath ||
        !parentColumn ||
        (parentCollectionSlug && relationshipField.relationTo !== parentCollectionSlug)
      ) {
        throw new Error(
          `Polymorphic join collection "${collection}" has no supported relationship at "${field.on}"`,
        )
      }

      const relationshipLocale = relationshipPath.locale
      const pathSegments = relationshipPath.path.split('.')
      const isPostgres = adapter.name === 'postgres'
      // Array markers are tracked separately so a literal `%` in a field name stays literal.
      const relationshipPathPattern = pathSegments
        .map((segment, index) => {
          if (relationshipPath.arrayPositionIndices.includes(index)) {
            return isPostgres ? '%' : '*'
          }

          return isPostgres ? segment.replace(/[\\%_]/g, '\\$&') : segment.replace(/[[*?]/g, '[$&]')
        })
        .join('.')
      const expectedDotCount = pathSegments.length - 1
      // SQLite GLOB compares field names case-sensitively; the dot count keeps wildcards in one segment.
      const relationshipPathCondition = relationshipPath.arrayPositionIndices.length
        ? and(
            isPostgres
              ? sql`${relationshipTable.path} like ${relationshipPathPattern} escape '\\'`
              : sql`${relationshipTable.path} glob ${relationshipPathPattern}`,
            sql`length(${relationshipTable.path}) - length(replace(${relationshipTable.path}, '.', '')) = ${expectedDotCount}`,
          )
        : eq(relationshipTable.path, relationshipPath.path)
      // The relationship row belongs to the target row's ID, which is a version ID for drafts.
      const relationshipRowCondition = and(
        eq(table['id'], relationshipTable.parent),
        relationshipPathCondition,
        relationshipPath.isLocalized && relationshipLocale && relationshipLocale !== 'all'
          ? eq(relationshipTable.locale, relationshipLocale)
          : undefined,
      )

      return {
        collection,
        parentColumn,
        relationshipRowCondition,
        relationshipTable,
        shouldUseVersionTable,
        table,
      }
    } else {
      if (relationshipPath?.arrayPositionIndices.length) {
        // A singular reference inside an array is a column on the array table.
        const arrayJoins: BuildQueryJoinAliases = []
        const resolvedColumn = getTableColumnFromPath({
          adapter,
          collectionPath: relationshipFieldPath,
          fields,
          joins: arrayJoins,
          locale,
          parentIsLocalized: false,
          pathSegments: relationshipFieldPath.split('.'),
          selectFields: {},
          tableName,
          value: undefined,
        })
        const parentColumn = resolvedColumn.columnName
          ? resolvedColumn.table[resolvedColumn.columnName]
          : undefined

        if (!parentColumn) {
          throw new Error(
            `Polymorphic join collection "${collection}" has no supported relationship at "${field.on}"`,
          )
        }

        return { arrayJoins, collection, parentColumn, shouldUseVersionTable, table }
      }

      const relationshipColumnName = relationshipFieldPath.replaceAll('.', '_')
      const parentColumn = table[relationshipColumnName]
      if (!parentColumn) {
        throw new Error(
          `Polymorphic join collection "${collection}" has no "${relationshipColumnName}" column`,
        )
      }

      return { collection, parentColumn, shouldUseVersionTable, table }
    }
  })
  const sortField = getSortField({ adapter, collections, sort })
  const sortOrder = sortField.startsWith('-') ? desc : asc
  const sortFieldPath = sortField.replace('-', '')
  const sortPath = sortFieldPath.split('.').join('_')
  const readsAllLocales = !locale || locale === 'all'
  let unionQuery: null | SQLiteSelect = null

  for (const [index, collectionTable] of collectionTables.entries()) {
    const {
      arrayJoins,
      collection,
      parentColumn,
      relationshipRowCondition,
      relationshipTable,
      shouldUseVersionTable,
      table,
    } = collectionTable
    const branchReadState = resolveBranchReadState({ collectionSlug: collection, req })
    const branchPredicate = branchReadState.useBranching
      ? null
      : getBranchPredicateSync({ collectionSlug: collection, req })
    const collectionWhere = branchPredicate ? combineQueries(where ?? {}, branchPredicate) : where
    const wherePlan: PolymorphicJoinWherePlan = collectionWhere
      ? createPolymorphicJoinWherePlan({
          adapter,
          collections,
          readDraftChildren: draftsEnabled || versions,
          where: collectionWhere,
        })
      : new Map()

    const sortFieldAtPath = getFieldByPath({
      fields: adapter.payload.collections[collection].config.flattenedFields,
      path: sortFieldPath,
    })
    const hasLocalizedSort = Boolean(sortFieldAtPath?.pathHasLocalized)
    const hasLocalizedWhere = [...wherePlan.values()].some((pathPlan) => {
      const collectionField = pathPlan.fieldsByCollection.get(collection)

      return collectionField?.type === 'scalar' && collectionField.isLocalized
    })
    const needsLocaleRows = hasLocalizedSort || hasLocalizedWhere
    const localesTable = adapter.tables[`${getTableName(table)}${adapter.localesSuffix}`]
    const storedIDColumn = shouldUseVersionTable ? table['parent'] : table['id']
    const branchIDColumn = table[shouldUseVersionTable ? '_branchParent' : '_branchDocID']
    const idColumn =
      (branchReadState.useBranching || branchPredicate) && branchIDColumn
        ? sql`COALESCE(${branchIDColumn}, ${storedIDColumn})`
        : storedIDColumn
    const sortTable = hasLocalizedSort ? localesTable : table
    const versionSortColumnName = `version_${sortPath}`
    const sortColumnName = shouldUseVersionTable ? versionSortColumnName : sortPath
    let sortColumn = sortTable?.[sortColumnName]

    if (sortFieldPath === 'id') {
      sortColumn = idColumn
    }

    const shouldCollapseLocaleRows = needsLocaleRows && readsAllLocales
    // A shared sort value lets DISTINCT collapse translations of the same document.
    const sortValue =
      shouldCollapseLocaleRows && hasLocalizedSort && sortColumn
        ? sql`first_value(${sortColumn}) over (
            partition by ${parentColumn}, ${table['id']}
            order by ${sortOrder(sortColumn)} nulls last
          )`
        : (sortColumn ?? null)
    // Return document IDs so versioned targets can be populated by their parent.
    const selectFields = {
      id: sql`${idColumn}`.as('id'),
      parent: sql`${parentColumn}`.as('parent'),
      relationTo: sql`${collection}`.as('relationTo'),
      sortValue: sql`${sortValue}`.as('sortValue'),
    }
    const parsedCollectionWhere =
      collectionWhere && Object.keys(collectionWhere).length > 0
        ? buildPolymorphicJoinWhere({
            adapter,
            collection,
            locale,
            shouldUseVersionTable,
            table,
            where: collectionWhere,
            wherePlan,
          })
        : undefined
    let whereConstraint: SQL | undefined

    if (parsedCollectionWhere === false) {
      // `relationTo` rules this collection out, but the union needs at least one branch.
      if (unionQuery !== null || index < collectionTables.length - 1) {
        continue
      }

      whereConstraint = sql.raw('false')
    } else if (parsedCollectionWhere !== true) {
      whereConstraint = parsedCollectionWhere
    }

    // Multiple relationship rows can match one target; count and page the document once.
    const shouldDeduplicate =
      Boolean(relationshipTable || arrayJoins?.length) || shouldCollapseLocaleRows
    let collectionQuery = (
      shouldDeduplicate ? db.selectDistinct(selectFields) : db.select(selectFields)
    )
      .from(table)
      .$dynamic()

    if (relationshipTable) {
      collectionQuery = collectionQuery.innerJoin(relationshipTable, relationshipRowCondition)
    }

    for (const { condition, table: arrayTable } of arrayJoins ?? []) {
      collectionQuery = collectionQuery.innerJoin(arrayTable, condition)
    }

    if (needsLocaleRows) {
      collectionQuery = collectionQuery.leftJoin(
        localesTable,
        and(
          eq(table['id'], localesTable._parentID),
          locale && locale !== 'all' ? eq(localesTable._locale, locale) : undefined,
        ),
      )
    }

    // Older versions may contain the same relationship; exclude them before counting and paging.
    collectionQuery = collectionQuery.where(
      and(
        whereConstraint,
        branchReadState.useBranching
          ? buildBranchVisibility({
              adapter,
              branch: branchReadState.branch,
              canonicalIDExpression: sql`${idColumn}`,
              collectionSlug: collection,
              table,
            })
          : undefined,
        shouldUseVersionTable ? eq(table['latest'], true) : undefined,
      ),
    )

    if (unionQuery === null) {
      unionQuery = collectionQuery
    } else {
      unionQuery = unionQuery.unionAll(collectionQuery)
    }
  }

  const subQueryAlias = `${columnName}_subquery`
  // A versioned parent has a separate version ID; relationships point at its document ID.
  const parentIDColumn = adapter.tables[currentTableName][versions ? 'parent' : 'id']
  const parentID = sql`${sql.identifier(currentTableName)}.${sql.identifier(parentIDColumn.name)}`
  const parentConstraint = eq(parentID, sql`${sql.identifier(subQueryAlias)}."parent"`)
  const countExpression = shouldCount
    ? sql`${db
        .select({ count: count() })
        .from(sql`${unionQuery.as(subQueryAlias)}`)
        .where(parentConstraint)}`.as(`${columnName}_count`)
    : undefined

  const sortedUnionAlias = `${columnName}_sorted`
  let limitOffsetSQL = sql.empty()

  if (limit) {
    limitOffsetSQL = sql` LIMIT ${limit}`
  }

  if (page && limit !== 0) {
    const offset = (page - 1) * pageSize

    if (offset > 0) {
      limitOffsetSQL = sql`${limitOffsetSQL} OFFSET ${offset}`
    }
  }

  const parentWhere = eq(sql`${sql.identifier(sortedUnionAlias)}."parent"`, parentID)
  // Sort each parent's rows before limiting; relationTo and ID keep equal sort values stable.
  const documents = sql`(
    SELECT ${jsonAggBuildObject(adapter, {
      id: sql.raw(`"${subQueryAlias}"."id"`),
      relationTo: sql.raw(`"${subQueryAlias}"."relationTo"`),
    })}
    FROM (
      SELECT * FROM ${sql`${unionQuery.as(sortedUnionAlias)}`}
      WHERE ${parentWhere}
      order by ${sortOrder(sql`"sortValue"`)}, ${asc(sql`"relationTo"`)}, ${asc(sql`"id"`)}${limitOffsetSQL}
    ) AS ${sql.raw(`"${subQueryAlias}"`)}
  )`.as(columnName)

  return {
    columnName,
    count: countExpression,
    documents,
  }
}

const getSortField = ({
  adapter,
  collections,
  sort,
}: {
  adapter: DrizzleAdapter
  collections: string[]
  sort?: string
}): string => {
  if (sort) {
    return sort
  }

  const hasCreatedAt = collections.some((collection) =>
    adapter.payload.collections[collection].config.fields.some(
      (field) => field.type === 'date' && field.name === 'createdAt',
    ),
  )

  return hasCreatedAt ? '-createdAt' : 'id'
}
