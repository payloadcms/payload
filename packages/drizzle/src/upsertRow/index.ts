import type { SQL, Table } from 'drizzle-orm'
import type { LibSQLDatabase } from 'drizzle-orm/libsql'
import type { SelectedFields } from 'drizzle-orm/sqlite-core'
import type { TypeWithID } from 'payload'

import { and, desc, eq, getTableColumns, isNull, or } from 'drizzle-orm'
import { branchField, MAIN_BRANCH } from 'payload'

import type { Args } from './types.js'

type RelationshipRow = {
  [key: string]: number | string | undefined // For relationship ID columns like categoriesID, moviesID, etc.
  id?: number | string
  locale?: string
  order: number
  parent: number | string // Drizzle table uses 'parent' key
  path: string
}

import { buildFindManyArgs } from '../find/buildFindManyArgs.js'
import { transform } from '../transform/read/index.js'
import { transformForWrite } from '../transform/write/index.js'
import { hasCompanionRelation } from '../utilities/hasCompanionRelation.js'
import { markWrite } from '../utilities/readAfterWrite.js'
import { appendArrayRows } from './appendArrayRows.js'
import { deleteExistingArrayRows } from './deleteExistingArrayRows.js'
import { deleteExistingRowsByPath, excludeAppendedArrayPaths } from './deleteExistingRowsByPath.js'
import { handleUpsertError } from './handleUpsertError.js'
import { insertArrayAndBlockRows } from './insertArrayAndBlockRows.js'
import { shouldUseOptimizedUpsertRow } from './shouldUseOptimizedUpsertRow.js'

/**
 * If `id` is provided, it will update the row with that ID.
 * If `where` is provided, it will update the row that matches the `where`
 * If neither `id` nor `where` is provided, it will create a new row.
 */
export const upsertRow = async <T extends Record<string, unknown> | TypeWithID>({
  id,
  adapter,
  collectionSlug,
  data,
  db,
  fields,
  globalSlug,
  ignoreResult,
  isRestoringVersion,
  // TODO:
  // When we support joins for write operations (create/update) - pass collectionSlug to the buildFindManyArgs
  // Make a new argument in upsertRow.ts and pass the slug from every operation.
  customID,
  joinQuery: _joinQuery,
  operation,
  path = '',
  req,
  select,
  tableName,
  upsertConflictData,
  upsertTarget,
  where,
}: Args): Promise<null | T> => {
  if (operation === 'create' && !data.createdAt) {
    data.createdAt = new Date().toISOString()
  }

  markWrite(adapter)

  let insertedRow: Record<string, unknown> = { id }
  if (id && !isRestoringVersion && shouldUseOptimizedUpsertRow({ data, fields })) {
    try {
      const transformedForWrite = transformForWrite({
        adapter,
        data,
        enableAtomicWrites: true,
        fields,
        tableName,
      })
      const { row } = transformedForWrite
      const { arraysToPush } = transformedForWrite

      const drizzle = db as LibSQLDatabase
      const updateWhere = where
        ? and(eq(adapter.tables[tableName].id, id), where)
        : eq(adapter.tables[tableName].id, id)

      await appendArrayRows({
        adapter,
        appends: arraysToPush,
        db,
        parentID: id,
        parentTableName: tableName,
      })

      // If row.updatedAt is not set, delete it to avoid triggering hasDataToUpdate. `updatedAt` may be explicitly set to null to
      // disable triggering hasDataToUpdate.
      if (typeof row.updatedAt === 'undefined' || row.updatedAt === null) {
        delete row.updatedAt
      }

      const localeTableName = `${tableName}${adapter.localesSuffix}`
      const hasLocaleBranch =
        typeof row[branchField] === 'string' &&
        Boolean(adapter.rawTables[localeTableName]?.columns[branchField])

      const hasDataToUpdate = Object.keys(row).length > 0

      // Then, handle regular row update
      if (ignoreResult && !hasLocaleBranch) {
        if (hasDataToUpdate) {
          // Only update row if there is something to update.
          // A single $push can complete without updating the document row.
          await drizzle.update(adapter.tables[tableName]).set(row).where(updateWhere)
        }
        return ignoreResult === 'idOnly' ? ({ id } as T) : null
      }

      const findManyArgs = buildFindManyArgs({
        adapter,
        depth: 0,
        fields,
        joinQuery: false,
        select,
        tableName,
      })

      const findManyKeysLength = Object.keys(findManyArgs).length
      const hasOnlyColumns = Object.keys(findManyArgs.columns || {}).length > 0

      if (!hasDataToUpdate) {
        // Nothing to update => just fetch current row and return
        findManyArgs.where = updateWhere

        const doc = await db.query[tableName].findFirst(findManyArgs)

        if (!doc) {
          return null
        }

        return transform<T>({
          adapter,
          config: adapter.payload.config,
          data: doc,
          fields,
          joinQuery: false,
          tableName,
        })
      }

      if (!hasLocaleBranch && (findManyKeysLength === 0 || hasOnlyColumns)) {
        // Optimization - No need for joins => can simply use returning(). This is optimal for very simple collections
        // without complex fields that live in separate tables like blocks, arrays, relationships, etc.

        const returningFields = buildReturningFields({
          findManyArgs,
          table: adapter.tables[tableName],
        })

        const docs = await drizzle
          .update(adapter.tables[tableName])
          .set(row)
          .where(updateWhere)
          .returning(returningFields)

        if (!docs[0]) {
          return null
        }

        return transform<T>({
          adapter,
          config: adapter.payload.config,
          data: docs[0],
          fields,
          joinQuery: false,
          tableName,
        })
      }

      const updateLocaleBranch = async () => {
        const localeTable = adapter.tables[localeTableName]
        await drizzle
          .update(localeTable)
          .set({ [branchField]: row[branchField] })
          .where(eq(localeTable._parentID, insertedRow.id))
          .catch((error: unknown) =>
            handleUpsertError({
              id,
              adapter,
              collectionSlug,
              error,
              globalSlug,
              req,
              tableName: localeTableName,
            }),
          )
      }

      // Outside a transaction, changing the parent branch immediately exposes the document.
      // Claim its localized unique keys before publishing the parent by ID.
      const shouldPromoteLocalesFirst =
        hasLocaleBranch &&
        !where &&
        !req?.transactionID &&
        row[branchField] === MAIN_BRANCH &&
        Object.keys(data).length === 1
      if (shouldPromoteLocalesFirst) {
        await updateLocaleBranch()
      }

      // DB Update that needs the result, potentially with joins => need to update first, then find. returning() does not work with joins.

      const docs = await drizzle
        .update(adapter.tables[tableName])
        .set(row)
        .where(updateWhere)
        .returning({
          id: adapter.tables[tableName].id,
        })

      if (!docs[0]) {
        return null
      }

      insertedRow = docs[0]

      // Localized unique indexes include the branch on each locale row.
      // Promoting only the parent would leave its slugs indexed on the source branch.
      if (hasLocaleBranch) {
        if (!shouldPromoteLocalesFirst) {
          await updateLocaleBranch()
        }
        if (ignoreResult) {
          return ignoreResult === 'idOnly' ? ({ id } as T) : null
        }
      }

      findManyArgs.where = eq(adapter.tables[tableName].id, insertedRow.id)

      const doc = await db.query[tableName].findFirst(findManyArgs)

      return transform<T>({
        adapter,
        config: adapter.payload.config,
        data: doc,
        fields,
        joinQuery: false,
        tableName,
      })
    } catch (error) {
      handleUpsertError({ id, adapter, collectionSlug, error, globalSlug, req, tableName })
    }
  }
  // Split out the incoming data into the corresponding:
  // base row, locales, relationships, blocks, and arrays
  const rowToInsert = transformForWrite({
    adapter,
    data,
    enableAtomicWrites: false,
    fields,
    isRestoringVersion,
    path,
    tableName,
  })
  const conflictWrite = upsertConflictData
    ? transformForWrite({
        adapter,
        data: upsertConflictData,
        enableAtomicWrites: false,
        fields,
        path,
        tableName,
      })
    : rowToInsert
  let nestedWrite = rowToInsert
  let isUpdatingAfterInsertConflict = false

  if (customID) {
    nestedWrite.row.id = customID
  }

  // First, we insert the main row
  try {
    if (operation === 'update') {
      const target = upsertTarget || adapter.tables[tableName].id

      // Check if we only have relationship operations and no main row data to update
      // Exclude timestamp-only updates when we only have relationship operations.
      // Localized field updates live in the `_locales` table, so the main row may only
      // contain timestamps — in that case the parent row's `updatedAt` must still bump.
      const rowKeys = Object.keys(nestedWrite.row)
      const hasLocalizedData = Object.keys(nestedWrite.locales).length > 0
      const hasMainRowData =
        rowKeys.length > 0 &&
        (hasLocalizedData || !rowKeys.every((key) => key === 'updatedAt' || key === 'createdAt'))

      if (hasMainRowData) {
        if (id) {
          nestedWrite.row.id = id
          ;[insertedRow] = await adapter.insert({
            db,
            onConflictDoUpdate: where
              ? { set: conflictWrite.row, target, where }
              : { set: conflictWrite.row, target },
            tableName,
            values: nestedWrite.row,
          })
        } else if (upsertConflictData && upsertTarget) {
          // The parent conflict is atomic. Child-table replacements are serialized only
          // when the caller's transaction spans this complete upsert.
          const targetKey = Object.entries(adapter.tables[tableName]).find(
            ([, column]) => column === target,
          )?.[0]
          const targetValue = targetKey ? nestedWrite.row[targetKey] : undefined

          if (!targetKey || typeof targetValue === 'undefined') {
            throw new Error(`Could not resolve the upsert target value for table "${tableName}".`)
          }

          for (let attempt = 0; attempt < 10; attempt++) {
            ;[insertedRow] = await adapter.insert({
              db,
              onConflictDoNothing: { target },
              tableName,
              values: nestedWrite.row,
            })

            if (insertedRow) {
              break
            }

            const updateWhere = where
              ? and(eq(target, targetValue), where)
              : eq(target, targetValue)
            const updatedRows = await (db as LibSQLDatabase)
              .update(adapter.tables[tableName])
              .set(conflictWrite.row)
              .where(updateWhere)
              .returning()

            if (updatedRows[0]) {
              insertedRow = updatedRows[0]
              nestedWrite = conflictWrite
              isUpdatingAfterInsertConflict = true
              break
            }

            if (where) {
              return null
            }
          }

          if (!insertedRow) {
            throw new Error(`Could not upsert a stable row in table "${tableName}".`)
          }
        } else {
          ;[insertedRow] = await adapter.insert({
            db,
            onConflictDoUpdate: { set: conflictWrite.row, target, where },
            tableName,
            values: nestedWrite.row,
          })
        }

        if (!insertedRow) {
          return null
        }
      } else {
        // No main row data to update, just use the existing ID
        insertedRow = { id }
      }
    } else {
      if (adapter.allowIDOnCreate && data.id) {
        nestedWrite.row.id = data.id
      }
      ;[insertedRow] = await adapter.insert({
        db,
        tableName,
        values: nestedWrite.row,
      })
    }

    await appendArrayRows({
      adapter,
      appends: nestedWrite.arraysToPush,
      db,
      parentID: insertedRow.id,
      parentTableName: tableName,
    })

    const localesToInsert: Record<string, unknown>[] = []
    const relationsToInsert: Record<string, unknown>[] = []
    const textsToInsert: Record<string, unknown>[] = []
    const numbersToInsert: Record<string, unknown>[] = []
    const localeTableName = `${tableName}${adapter.localesSuffix}`
    const shouldStampLocaleBranch = Boolean(
      adapter.rawTables[localeTableName]?.columns[branchField],
    )

    // If there are locale rows with data, add the parent and locale to each
    if (Object.keys(nestedWrite.locales).length > 0) {
      Object.entries(nestedWrite.locales).forEach(([locale, localeRow]) => {
        localeRow._parentID = insertedRow.id
        localeRow._locale = locale
        if (shouldStampLocaleBranch) {
          localeRow[branchField] = insertedRow[branchField] ?? data[branchField] ?? MAIN_BRANCH
        }
        localesToInsert.push(localeRow)
      })
    }

    // If there are relationships, add parent to each
    if (nestedWrite.relationships.length > 0) {
      nestedWrite.relationships.forEach((relation) => {
        relation.parent = insertedRow.id
        relationsToInsert.push(relation)
      })
    }

    // If there are texts, add parent to each
    if (nestedWrite.texts.length > 0) {
      nestedWrite.texts.forEach((textRow) => {
        textRow.parent = insertedRow.id
        textsToInsert.push(textRow)
      })
    }

    // If there are numbers, add parent to each
    if (nestedWrite.numbers.length > 0) {
      nestedWrite.numbers.forEach((numberRow) => {
        numberRow.parent = insertedRow.id
        numbersToInsert.push(numberRow)
      })
    }

    // //////////////////////////////////
    // INSERT LOCALES
    // //////////////////////////////////

    if (localesToInsert.length > 0) {
      const localeTable = adapter.tables[`${tableName}${adapter.localesSuffix}`]

      if (operation === 'update' && isUpdatingAfterInsertConflict) {
        for (const localeRow of localesToInsert) {
          await adapter.insert({
            db,
            onConflictDoUpdate: {
              set: localeRow,
              target: [localeTable._locale, localeTable._parentID],
            },
            tableName: localeTableName,
            values: localeRow,
          })
        }
      } else {
        if (operation === 'update') {
          await adapter.deleteWhere({
            db,
            tableName: localeTableName,
            where: eq(localeTable._parentID, insertedRow.id),
          })
        }

        await adapter.insert({
          db,
          tableName: localeTableName,
          values: localesToInsert,
        })
      }
    }

    // //////////////////////////////////
    // INSERT RELATIONSHIPS
    // //////////////////////////////////

    const relationshipsTableName = `${tableName}${adapter.relationshipsSuffix}`

    if (operation === 'update' && hasCompanionRelation({ adapter, relation: '_rels', tableName })) {
      // Filter out specific item deletions (those with itemToRemove) from general path deletions
      const generalRelationshipDeletes = nestedWrite.relationshipsToDelete.filter(
        (rel) => !('itemToRemove' in rel),
      )

      await deleteExistingRowsByPath({
        adapter,
        appends: nestedWrite.arraysToPush,
        db,
        isRestoringVersion,
        localeColumnName: 'locale',
        parentColumnName: 'parent',
        parentID: insertedRow.id,
        pathColumnName: 'path',
        pathPrefixesToDelete: nestedWrite.pathPrefixesToDelete,
        rows: [...relationsToInsert, ...generalRelationshipDeletes],
        tableName: relationshipsTableName,
      })
    }

    if (relationsToInsert.length > 0) {
      await adapter.insert({
        db,
        tableName: relationshipsTableName,
        values: relationsToInsert,
      })
    }

    // //////////////////////////////////
    // HANDLE RELATIONSHIP $push OPERATIONS
    // //////////////////////////////////

    if (nestedWrite.relationshipsToAppend.length > 0) {
      // Prepare all relationships for batch insert (order will be set after max query)
      const relationshipsToInsert = nestedWrite.relationshipsToAppend.map((rel) => {
        const parentId = id || insertedRow.id
        const row: Record<string, unknown> = {
          parent: parentId, // Use 'parent' key for Drizzle table
          path: rel.path,
        }

        // Only add locale if this relationship table has a locale column
        const relationshipTable = adapter.rawTables[relationshipsTableName]
        if (rel.locale && relationshipTable && relationshipTable.columns.locale) {
          row.locale = rel.locale
        }

        if (rel.relationTo) {
          // Use camelCase key for Drizzle table (e.g., categoriesID not categories_id)
          row[`${rel.relationTo}ID`] = rel.value
        }

        return row
      })

      if (relationshipsToInsert.length > 0) {
        // Check for potential duplicates
        const relationshipTable = adapter.tables[relationshipsTableName]

        if (relationshipTable) {
          // Build conditions only if we have relationships to check
          if (relationshipsToInsert.length === 0) {
            return // No relationships to insert
          }

          const conditions = relationshipsToInsert.map((row: RelationshipRow) => {
            const parts = [
              eq(relationshipTable.parent, row.parent),
              eq(relationshipTable.path, row.path),
            ]

            // Add locale condition
            if (row.locale !== undefined && relationshipTable.locale) {
              parts.push(eq(relationshipTable.locale, row.locale))
            } else if (relationshipTable.locale) {
              parts.push(isNull(relationshipTable.locale))
            }

            // Add all relationship ID matches using schema fields
            for (const [key, value] of Object.entries(row)) {
              if (key.endsWith('ID') && value != null) {
                const column = relationshipTable[key]
                if (column && typeof column === 'object') {
                  parts.push(eq(column, value))
                }
              }
            }

            return and(...parts)
          })

          // Get both existing relationships AND max order in a single query
          let existingRels: Record<string, unknown>[] = []
          let maxOrder = 0

          if (conditions.length > 0) {
            // Query for existing relationships
            existingRels = await (db as any)
              .select()
              .from(relationshipTable)
              .where(or(...conditions))
          }

          // Get max order for this parent across all paths in a single query
          const parentId = id || insertedRow.id
          const maxOrderResult = await (db as any)
            .select({ maxOrder: relationshipTable.order })
            .from(relationshipTable)
            .where(eq(relationshipTable.parent, parentId))
            .orderBy(desc(relationshipTable.order))
            .limit(1)

          if (maxOrderResult.length > 0 && maxOrderResult[0].maxOrder) {
            maxOrder = maxOrderResult[0].maxOrder
          }

          // Set order values for all relationships based on max order
          relationshipsToInsert.forEach((row, index) => {
            row.order = maxOrder + index + 1
          })

          // Filter out relationships that already exist
          const relationshipsToActuallyInsert = relationshipsToInsert.filter((newRow) => {
            return !existingRels.some((existingRow: Record<string, unknown>) => {
              // Check if this relationship already exists
              let matches = existingRow.parent === newRow.parent && existingRow.path === newRow.path

              if (newRow.locale !== undefined) {
                matches = matches && existingRow.locale === newRow.locale
              }

              // Check relationship value matches - convert to camelCase for comparison
              for (const key of Object.keys(newRow)) {
                if (key.endsWith('ID')) {
                  // Now using camelCase keys
                  matches = matches && existingRow[key] === newRow[key]
                }
              }

              return matches
            })
          })

          // Insert only non-duplicate relationships
          if (relationshipsToActuallyInsert.length > 0) {
            await adapter.insert({
              db,
              tableName: relationshipsTableName,
              values: relationshipsToActuallyInsert,
            })
          }
        }
      }
    }

    // //////////////////////////////////
    // HANDLE RELATIONSHIP $remove OPERATIONS
    // //////////////////////////////////

    if (nestedWrite.relationshipsToDelete.some((rel) => 'itemToRemove' in rel)) {
      const relationshipTable = adapter.tables[relationshipsTableName]

      if (relationshipTable) {
        for (const relToDelete of nestedWrite.relationshipsToDelete) {
          if ('itemToRemove' in relToDelete && relToDelete.itemToRemove) {
            const item = relToDelete.itemToRemove
            const parentId = (id || insertedRow.id) as number | string

            const conditions = [
              eq(relationshipTable.parent, parentId),
              eq(relationshipTable.path, relToDelete.path),
            ]

            // Add locale condition if this relationship table has a locale column
            if (adapter.rawTables[relationshipsTableName]?.columns.locale) {
              if (relToDelete.locale) {
                conditions.push(eq(relationshipTable.locale, relToDelete.locale))
              } else {
                conditions.push(isNull(relationshipTable.locale))
              }
            }

            // Handle polymorphic vs simple relationships
            if (typeof item === 'object' && 'relationTo' in item) {
              // Polymorphic relationship - convert to camelCase key
              const camelKey = `${item.relationTo}ID`
              if (relationshipTable[camelKey]) {
                conditions.push(eq(relationshipTable[camelKey], item.value))
              }
            } else if (relToDelete.relationTo) {
              // Simple relationship - convert to camelCase key
              const camelKey = `${relToDelete.relationTo}ID`
              if (relationshipTable[camelKey]) {
                conditions.push(eq(relationshipTable[camelKey], item))
              }
            }

            // Execute DELETE using Drizzle query builder
            await adapter.deleteWhere({
              db,
              tableName: relationshipsTableName,
              where: and(...conditions),
            })
          }
        }
      }
    }

    // //////////////////////////////////
    // INSERT hasMany TEXTS
    // //////////////////////////////////

    const textsTableName = `${tableName}_texts`

    if (
      operation === 'update' &&
      hasCompanionRelation({ adapter, relation: '_texts', tableName })
    ) {
      await deleteExistingRowsByPath({
        adapter,
        appends: nestedWrite.arraysToPush,
        db,
        isRestoringVersion,
        localeColumnName: 'locale',
        parentColumnName: 'parent',
        parentID: insertedRow.id,
        pathColumnName: 'path',
        pathPrefixesToDelete: nestedWrite.pathPrefixesToDelete,
        rows: [...textsToInsert, ...nestedWrite.textsToDelete],
        tableName: textsTableName,
      })
    }

    if (textsToInsert.length > 0) {
      await adapter.insert({
        db,
        tableName: textsTableName,
        values: textsToInsert,
      })
    }

    // //////////////////////////////////
    // INSERT hasMany NUMBERS
    // //////////////////////////////////

    const numbersTableName = `${tableName}_numbers`

    if (
      operation === 'update' &&
      hasCompanionRelation({ adapter, relation: '_numbers', tableName })
    ) {
      await deleteExistingRowsByPath({
        adapter,
        appends: nestedWrite.arraysToPush,
        db,
        isRestoringVersion,
        localeColumnName: 'locale',
        parentColumnName: 'parent',
        parentID: insertedRow.id,
        pathColumnName: 'path',
        pathPrefixesToDelete: nestedWrite.pathPrefixesToDelete,
        rows: [...numbersToInsert, ...nestedWrite.numbersToDelete],
        tableName: numbersTableName,
      })
    }

    if (numbersToInsert.length > 0) {
      await adapter.insert({
        db,
        tableName: numbersTableName,
        values: numbersToInsert,
      })
    }

    // //////////////////////////////////
    // INSERT ARRAYS AND BLOCKS
    // //////////////////////////////////

    if (operation === 'update') {
      for (const arrayTableName of Object.keys(nestedWrite.arrays)) {
        await deleteExistingArrayRows({
          adapter,
          db,
          parentID: insertedRow.id,
          preserveLocales: nestedWrite.arraysToPush[arrayTableName]?.locales,
          tableName: arrayTableName,
        })
      }
      for (const tableName of nestedWrite.blocksToDelete) {
        const blockTable = adapter.tables[tableName]
        await adapter.deleteWhere({
          db,
          tableName,
          where: and(
            eq(blockTable._parentID, insertedRow.id),
            excludeAppendedArrayPaths({
              appends: nestedWrite.arraysToPush,
              localeColumn: blockTable._locale,
              pathColumn: blockTable._path,
            }),
          )!,
        })
      }
    }

    await insertArrayAndBlockRows({
      adapter,
      blockRows: true,
      db,
      rowsByParent: [{ parentID: insertedRow.id, rows: nestedWrite.blocks }],
    })
    await insertArrayAndBlockRows({
      adapter,
      db,
      rowsByParent: [{ parentID: insertedRow.id, rows: nestedWrite.arrays }],
    })

    // //////////////////////////////////
    // INSERT hasMany SELECTS
    // //////////////////////////////////

    for (const [selectTableName, tableRows] of Object.entries(nestedWrite.selects)) {
      const selectTable = adapter.tables[selectTableName]
      const parentTableName = adapter.rawRelations[selectTableName]?.parent?.to
      // Replacing array or block rows already deletes their selections through the foreign key.
      if (operation === 'update' && parentTableName === tableName) {
        const scopes = nestedWrite.selectsToDelete[selectTableName] ?? []
        if (isRestoringVersion || scopes.length) {
          const parent = eq(selectTable.parent, insertedRow.id)
          let where = parent
          if (!isRestoringVersion) {
            const locales = scopes.filter((locale) => locale !== undefined)
            if (locales.length && !selectTable.locale) {
              throw new Error(
                `Could not limit the select replacement for table "${selectTableName}" to locale "${locales[0]}".`,
              )
            }
            if (selectTable.locale) {
              // The D1 adapter binds the entire locale list as one JSON parameter.
              where = and(
                parent,
                or(
                  locales.length ? adapter.operators.in(selectTable.locale, locales) : undefined,
                  scopes.includes(undefined) ? isNull(selectTable.locale) : undefined,
                ),
              )!
            }
          }

          await adapter.deleteWhere({ db, tableName: selectTableName, where })
        }
      }

      if (tableRows.length) {
        await adapter.insert({
          db,
          tableName: selectTableName,
          values: tableRows.map((row) => ({ ...row, parent: insertedRow.id })),
        })
      }
    }
  } catch (error) {
    handleUpsertError({ id, adapter, collectionSlug, error, globalSlug, req, tableName })
  }

  if (ignoreResult === 'idOnly') {
    return { id: insertedRow.id } as T
  }

  if (ignoreResult) {
    return data as T
  }

  // //////////////////////////////////
  // RETRIEVE NEWLY UPDATED ROW
  // //////////////////////////////////

  const findManyArgs = buildFindManyArgs({
    adapter,
    depth: 0,
    fields,
    joinQuery: false,
    select,
    tableName,
  })

  findManyArgs.where = eq(adapter.tables[tableName].id, insertedRow.id)

  const doc = await db.query[tableName].findFirst(findManyArgs)

  // //////////////////////////////////
  // TRANSFORM DATA
  // //////////////////////////////////

  const result = transform<T>({
    adapter,
    config: adapter.payload.config,
    data: doc,
    fields,
    joinQuery: false,
    tableName,
  })

  return result
}

/**
 * Builds the `RETURNING` selection for the single-query update path so it yields the same shape as
 * `findFirst(findManyArgs)`: columns excluded by `findManyArgs.columns` are skipped and
 * `findManyArgs.extras` are included. Point columns rely on this - they are excluded as raw
 * columns and selected through an `ST_AsGeoJSON` extra instead.
 */
function buildReturningFields({
  findManyArgs,
  table,
}: {
  findManyArgs: ReturnType<typeof buildFindManyArgs>
  table: Table
}): SelectedFields {
  const columns = findManyArgs.columns ?? {}
  const extras = (findManyArgs.extras ?? {}) as Record<string, SQL.Aliased>
  const hasIncludedColumns = Object.values(columns).some(Boolean)
  const returningFields: SelectedFields = {}

  if (hasIncludedColumns) {
    for (const [columnName, isIncluded] of Object.entries(columns)) {
      if (isIncluded) {
        returningFields[columnName] = table[columnName]
      }
    }
  } else {
    for (const [columnName, column] of Object.entries(getTableColumns(table))) {
      if (columns[columnName] !== false) {
        returningFields[columnName] = column
      }
    }
  }

  return Object.assign(returningFields, extras)
}
