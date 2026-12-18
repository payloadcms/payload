import { sql } from 'drizzle-orm'
import { APIError, type FlattenedField } from 'payload'
import { expandOwnDottedKey, fieldIsVirtual, fieldShouldBeLocalized } from 'payload/shared'
import toSnakeCase from 'to-snake-case'

import type { DrizzleAdapter } from '../../types.js'
import type {
  NumberToDelete,
  RelationshipToAppend,
  RelationshipToDelete,
  RowToInsert,
  TextToDelete,
} from './types.js'

import { isArrayOfRows } from '../../utilities/isArrayOfRows.js'
import { addBlockTablesToDelete } from './addBlockTablesToDelete.js'
import { transformArray, transformArrayAppend } from './array.js'
import { transformBlocks } from './blocks.js'
import { transformNumbers } from './numbers.js'
import { transformRelationship } from './relationships.js'
import { transformSelects } from './selects.js'
import { transformTexts } from './texts.js'

type Args = {
  adapter: DrizzleAdapter
  /**
   * This will delete the array table and then re-insert all the new array rows.
   */
  arrays: RowToInsert['arrays']
  /**
   * Array rows to push to the existing array. This will simply create
   * a new row in the array table.
   */
  arraysToPush: RowToInsert['arraysToPush']
  /**
   * This is the name of the base table
   */
  baseTableName: string
  blocks: RowToInsert['blocks']
  blocksToDelete: Set<string>
  /**
   * A snake-case field prefix, representing prior fields
   * Ex: my_group_my_named_tab_
   */
  columnPrefix: string
  data: Record<string, unknown>
  enableAtomicWrites?: boolean
  existingLocales?: Record<string, unknown>[]
  /**
   * A prefix that will retain camel-case formatting, representing prior fields
   * Ex: myGroup_myNamedTab_
   */
  fieldPrefix: string
  fields: FlattenedField[]
  forcedLocale?: string
  /**
   * Tracks whether the current traversion context is from array or block.
   */
  insideArrayOrBlock?: boolean
  isRestoringVersion?: boolean
  locales: {
    [locale: string]: Record<string, unknown>
  }
  numbers: Record<string, unknown>[]
  numbersToDelete: NumberToDelete[]
  parentIsLocalized: boolean
  /**
   * This is the name of the parent table
   */
  parentTableName: string
  path: string
  pathPrefixesToDelete: RowToInsert['pathPrefixesToDelete']
  relationships: Record<string, unknown>[]
  relationshipsToAppend: RelationshipToAppend[]
  relationshipsToDelete: RelationshipToDelete[]
  row: Record<string, unknown>
  selects: {
    [tableName: string]: Record<string, unknown>[]
  }
  /** Array and block rows delete their selections when the parent row is replaced. */
  selectsToDelete?: RowToInsert['selectsToDelete']
  texts: Record<string, unknown>[]
  textsToDelete: TextToDelete[]
  /**
   * Set to a locale code if this set of fields is traversed within a
   * localized array or block field
   */
  withinArrayOrBlockLocale?: string
}

export const traverseFields = ({
  adapter,
  arrays,
  arraysToPush,
  baseTableName,
  blocks,
  blocksToDelete,
  columnPrefix,
  data,
  enableAtomicWrites,
  existingLocales,
  fieldPrefix,
  fields,
  forcedLocale,
  insideArrayOrBlock = false,
  isRestoringVersion,
  locales,
  numbers,
  numbersToDelete,
  parentIsLocalized,
  parentTableName,
  path,
  pathPrefixesToDelete,
  relationships,
  relationshipsToAppend,
  relationshipsToDelete,
  row,
  selects,
  selectsToDelete,
  texts,
  textsToDelete,
  withinArrayOrBlockLocale,
}: Args) => {
  let fieldsMatched = false

  fields.forEach((field) => {
    let columnName = ''
    let fieldName = ''
    let fieldData: unknown

    if (fieldIsVirtual(field)) {
      return
    }

    // Mark that we found a matching field
    if (data[field.name] !== undefined) {
      fieldsMatched = true
    }

    columnName = `${columnPrefix || ''}${toSnakeCase(field.name)}`
    fieldName = `${fieldPrefix || ''}${field.name}`
    fieldData = data[field.name]

    const isLocalized = fieldShouldBeLocalized({ field, parentIsLocalized })

    if (field.type === 'array') {
      if (fieldData === undefined) {
        return
      }

      const arrayTableName = adapter.tableNameMap.get(`${parentTableName}_${columnName}`)!
      const arrayPathPrefix = `${path || ''}${field.name}.`

      let valuesByLocale: [locale: string | undefined, value: unknown][]
      if (isLocalized) {
        if (fieldData === null || typeof fieldData !== 'object') {
          return
        }
        valuesByLocale = Object.entries(fieldData)
      } else {
        valuesByLocale = [[undefined, fieldData]]
      }

      for (const [locale, value] of valuesByLocale) {
        const args = {
          adapter,
          arrayPath: arrayPathPrefix,
          arrayTableName,
          baseTableName,
          field,
          locale,
          parentIsLocalized: parentIsLocalized || isLocalized,
          withinArrayOrBlockLocale: locale ?? withinArrayOrBlockLocale,
          writes: {
            blocks,
            blocksToDelete,
            numbers,
            numbersToDelete,
            pathPrefixesToDelete,
            relationships,
            relationshipsToDelete,
            texts,
            textsToDelete,
          },
        }

        if (value !== null && typeof value === 'object' && '$push' in value) {
          const append = (arraysToPush[arrayTableName] ??= {
            locales: [],
            path: arrayPathPrefix,
            rows: [],
          })
          if (locale !== undefined) {
            append.locales.push(locale)
          }
          const data = Array.isArray(value.$push) ? value.$push : [value.$push]
          append.rows = append.rows.concat(transformArrayAppend({ ...args, data }))
          continue
        }

        if (isLocalized && !Array.isArray(value)) {
          continue
        }
        if (!insideArrayOrBlock) {
          pathPrefixesToDelete.add(arrayPathPrefix)
        }
        const newRows = transformArray({ ...args, data: value })
        arrays[arrayTableName] = (arrays[arrayTableName] ?? []).concat(newRows)
      }

      return
    }

    if (field.type === 'blocks' && !adapter.blocksAsJSON) {
      // Empty block lists can be absent from a raw snapshot. Restores and replacement rows
      // must clear old blocks even when the field is omitted.
      if (fieldData === undefined && !insideArrayOrBlock && !isRestoringVersion) {
        return
      }

      addBlockTablesToDelete({ adapter, baseTableName, blocksToDelete, field })

      // Block rows are replaced in full like array rows, so their path-keyed rows are cleared by
      // prefix too. Only the outermost array or blocks field registers one, as it covers every
      // nested path.
      const blocksPathPrefix = `${path || ''}${field.name}.`

      if (isLocalized) {
        if (typeof data[field.name] === 'object' && data[field.name] !== null) {
          Object.entries(data[field.name]).forEach(([localeKey, localeData]) => {
            if (Array.isArray(localeData)) {
              if (!insideArrayOrBlock) {
                pathPrefixesToDelete.add(blocksPathPrefix)
              }

              transformBlocks({
                adapter,
                baseTableName,
                blocks,
                blocksToDelete,
                data: localeData,
                field,
                locale: localeKey,
                numbers,
                numbersToDelete,
                parentIsLocalized: parentIsLocalized || field.localized,
                path,
                pathPrefixesToDelete,
                relationships,
                relationshipsToDelete,
                texts,
                textsToDelete,
                withinArrayOrBlockLocale: localeKey,
              })
            }
          })
        }
      } else if (isArrayOfRows(fieldData)) {
        if (!insideArrayOrBlock) {
          pathPrefixesToDelete.add(blocksPathPrefix)
        }

        transformBlocks({
          adapter,
          baseTableName,
          blocks,
          blocksToDelete,
          data: fieldData,
          field,
          numbers,
          numbersToDelete,
          parentIsLocalized: parentIsLocalized || field.localized,
          path,
          pathPrefixesToDelete,
          relationships,
          relationshipsToDelete,
          texts,
          textsToDelete,
          withinArrayOrBlockLocale,
        })
      }

      return
    }

    if (field.type === 'group' || field.type === 'tab') {
      if (typeof data[field.name] === 'object' && data[field.name] !== null) {
        if (isLocalized) {
          Object.entries(data[field.name]).forEach(([localeKey, localeData]) => {
            traverseFields({
              adapter,
              arrays,
              arraysToPush,
              baseTableName,
              blocks,
              blocksToDelete,
              columnPrefix: `${columnName}_`,
              data: localeData as Record<string, unknown>,
              enableAtomicWrites,
              existingLocales,
              fieldPrefix: `${fieldName}_`,
              fields: field.flattenedFields,
              forcedLocale: localeKey,
              insideArrayOrBlock,
              isRestoringVersion,
              locales,
              numbers,
              numbersToDelete,
              parentIsLocalized: parentIsLocalized || field.localized,
              parentTableName,
              path: `${path || ''}${field.name}.`,
              pathPrefixesToDelete,
              relationships,
              relationshipsToAppend,
              relationshipsToDelete,
              row,
              selects,
              selectsToDelete,
              texts,
              textsToDelete,
              withinArrayOrBlockLocale: localeKey,
            })
          })
        } else {
          const groupData = data[field.name] as Record<string, unknown>

          traverseFields({
            adapter,
            arrays,
            arraysToPush,
            baseTableName,
            blocks,
            blocksToDelete,
            columnPrefix: `${columnName}_`,
            data: groupData,
            enableAtomicWrites,
            existingLocales,
            fieldPrefix: `${fieldName}_`,
            fields: field.flattenedFields,
            forcedLocale,
            insideArrayOrBlock,
            isRestoringVersion,
            locales,
            numbers,
            numbersToDelete,
            parentIsLocalized: parentIsLocalized || field.localized,
            parentTableName,
            path: `${path || ''}${field.name}.`,
            pathPrefixesToDelete,
            relationships,
            relationshipsToAppend,
            relationshipsToDelete,
            row,
            selects,
            selectsToDelete,
            texts,
            textsToDelete,
            withinArrayOrBlockLocale,
          })
        }
      }

      return
    }

    if (
      ((field.type === 'relationship' || field.type === 'upload') &&
        (field.hasMany || Array.isArray(field.relationTo))) ||
      ((field.type === 'text' || field.type === 'number' || field.type === 'select') &&
        field.hasMany)
    ) {
      if (fieldData === undefined) {
        return
      }

      let valuesByLocale: [string | undefined, unknown][]
      if (isLocalized) {
        if (fieldData === null || typeof fieldData !== 'object') {
          return
        }
        valuesByLocale = Object.entries(fieldData)
      } else {
        valuesByLocale = [[withinArrayOrBlockLocale, fieldData]]
      }

      if (field.type === 'select') {
        const selectTableName = adapter.tableNameMap.get(`${parentTableName}_${columnName}`)!
        // An empty locale map still identifies the table to clear on a version restore.
        const rows = (selects[selectTableName] ??= [])
        for (const [locale, value] of valuesByLocale) {
          if (value !== null && !Array.isArray(value)) {
            continue
          }
          if (selectsToDelete) {
            const deletes = (selectsToDelete[selectTableName] ??= [])
            deletes.push(locale)
          }
          for (const row of transformSelects({ data: value, locale })) {
            rows.push(row)
          }
        }
        return
      }

      for (const [locale, value] of valuesByLocale) {
        const baseRow = { locale, path: `${path || ''}${field.name}` }

        if (field.type === 'relationship' || field.type === 'upload') {
          transformRelationship({
            baseRow,
            data: value,
            field,
            relationships,
            relationshipsToAppend,
            relationshipsToDelete,
          })
          continue
        }

        if (value !== null && !Array.isArray(value)) {
          continue
        }

        if (!Array.isArray(value) || !value.length) {
          const deletes = field.type === 'text' ? textsToDelete : numbersToDelete
          deletes.push(baseRow)
        } else if (field.type === 'text') {
          transformTexts({ baseRow, data: value, texts })
        } else {
          transformNumbers({ baseRow, data: value, numbers })
        }
      }

      return
    }

    if (field.type === 'relationship' || field.type === 'upload') {
      if (fieldData && typeof fieldData === 'object') {
        if (isLocalized) {
          Object.entries(fieldData).forEach(([localeKey, localeData]) => {
            if (
              localeData &&
              typeof localeData === 'object' &&
              'id' in localeData &&
              localeData.id
            ) {
              fieldData[localeKey] = localeData.id
            }
          })
        } else if ('id' in fieldData && fieldData.id) {
          fieldData = fieldData.id
        }
      }
    }

    const valuesToTransform: { localeKey?: string; ref: unknown; value: unknown }[] = []

    if (isLocalized) {
      if (typeof fieldData === 'object' && fieldData !== null) {
        Object.entries(fieldData).forEach(([localeKey, localeData]) => {
          if (!locales[localeKey]) {
            locales[localeKey] = {}
          }

          valuesToTransform.push({
            localeKey,
            ref: locales,
            value: localeData,
          })
        })
      }
    } else {
      let ref = row

      if (forcedLocale) {
        if (!locales[forcedLocale]) {
          locales[forcedLocale] = {}
        }
        ref = locales[forcedLocale]
      }

      valuesToTransform.push({ ref, value: fieldData })
    }

    valuesToTransform.forEach(({ localeKey, ref, value }) => {
      let formattedValue = value

      if (field.type === 'date') {
        if (fieldName === 'updatedAt' && formattedValue === null) {
          // If updatedAt is explicitly set to null, skip it entirely - don't add to row
          // This prevents the timestamp from being updated for session-only operations
          return // Skip this iteration
        } else if (fieldName === 'updatedAt' && typeof formattedValue === 'undefined') {
          // If updatedAt is undefined, set it to current time (normal behavior)
          formattedValue = new Date().toISOString()
        } else {
          if (typeof value === 'number' && !Number.isNaN(value)) {
            formattedValue = new Date(value).toISOString()
          } else if (value instanceof Date) {
            formattedValue = value.toISOString()
          }
        }
      }

      if (typeof value !== 'undefined') {
        if (value && field.type === 'point' && adapter.name !== 'sqlite') {
          formattedValue = sql`ST_GeomFromGeoJSON(${JSON.stringify(value)})`
        }

        if (field.type === 'text' && value && typeof value !== 'string') {
          formattedValue = JSON.stringify(value)
        }

        if (
          field.type === 'number' &&
          value &&
          typeof value === 'object' &&
          '$inc' in value &&
          typeof value.$inc === 'number'
        ) {
          if (!enableAtomicWrites) {
            throw new APIError(
              'The passed data must not contain any nested fields for atomic writes',
            )
          }

          formattedValue = sql.raw(`${columnName} + ${value.$inc}`)
        }
      }

      if (typeof formattedValue !== 'undefined') {
        if (localeKey) {
          ref[localeKey][fieldName] = formattedValue
        } else {
          ref[fieldName] = formattedValue
        }
      }
    })
  })

  // Handle dot-notation paths when no fields matched
  if (!fieldsMatched) {
    Object.keys(data).forEach((key) => {
      if (expandOwnDottedKey({ key, target: data })) {
        // Recursively process the newly created nested structure
        // The field traversal will naturally handle it if the field exists in the schema
        traverseFields({
          adapter,
          arrays,
          arraysToPush,
          baseTableName,
          blocks,
          blocksToDelete,
          columnPrefix,
          data,
          enableAtomicWrites,
          existingLocales,
          fieldPrefix,
          fields,
          forcedLocale,
          insideArrayOrBlock,
          isRestoringVersion,
          locales,
          numbers,
          numbersToDelete,
          parentIsLocalized,
          parentTableName,
          path,
          pathPrefixesToDelete,
          relationships,
          relationshipsToAppend,
          relationshipsToDelete,
          row,
          selects,
          selectsToDelete,
          texts,
          textsToDelete,
          withinArrayOrBlockLocale,
        })
      }
    })
  }
}
