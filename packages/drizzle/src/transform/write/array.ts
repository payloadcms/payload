import type { FlattenedArrayField } from 'payload'

import { fieldShouldBeLocalized } from 'payload/shared'

import type { DrizzleAdapter } from '../../types.js'
import type {
  ArrayRowToInsert,
  BlockRowToInsert,
  NumberToDelete,
  RelationshipToDelete,
  RowToInsert,
  TextToDelete,
} from './types.js'

import { isArrayOfRows } from '../../utilities/isArrayOfRows.js'
import { takePublicRowID } from './takePublicRowID.js'
import { traverseFields } from './traverseFields.js'

type Args = {
  adapter: DrizzleAdapter
  arrayTableName: string
  baseTableName: string
  blocks: {
    [blockType: string]: BlockRowToInsert[]
  }
  blocksToDelete: Set<string>
  data: unknown
  field: FlattenedArrayField
  isAppend?: boolean
  locale?: string
  numbers: Record<string, unknown>[]
  numbersToDelete: NumberToDelete[]
  parentIsLocalized: boolean
  path: string
  pathPrefixesToDelete: RowToInsert['pathPrefixesToDelete']
  relationships: Record<string, unknown>[]
  relationshipsToDelete: RelationshipToDelete[]
  texts: Record<string, unknown>[]
  textsToDelete: TextToDelete[]
  /**
   * Set to a locale code if this set of fields is traversed within a
   * localized array or block field
   */
  withinArrayOrBlockLocale?: string
}

export const transformArray = ({
  adapter,
  arrayTableName,
  baseTableName,
  blocks,
  blocksToDelete,
  data,
  field,
  isAppend,
  locale,
  numbers,
  numbersToDelete,
  parentIsLocalized,
  path,
  pathPrefixesToDelete,
  relationships,
  relationshipsToDelete,
  texts,
  textsToDelete,
  withinArrayOrBlockLocale,
}: Args) => {
  const newRows: ArrayRowToInsert[] = []
  const publicIDs = new Set<string>()

  const hasUUID = adapter.tables[arrayTableName]._uuid

  if (isArrayOfRows(data)) {
    data.forEach((arrayRow, i) => {
      const newRow: ArrayRowToInsert = {
        arrays: {},
        arraysToPush: {},
        locales: {},
        row: {
          _order: i + 1,
        },
        selects: {},
      }

      if (hasUUID) {
        newRow.row._uuid = takePublicRowID({ publicIDs, row: arrayRow, tableName: arrayTableName })
      }

      if (locale) {
        newRow.locales[locale] = {
          _locale: locale,
        }
      }

      if (fieldShouldBeLocalized({ field, parentIsLocalized }) && locale) {
        newRow.row._locale = locale
      }

      if (withinArrayOrBlockLocale) {
        newRow.row._locale = withinArrayOrBlockLocale
      }

      // Appended rows get their position from the database. Collect their relative paths until then.
      const appended:
        | Pick<RowToInsert, 'blocks' | 'numbers' | 'relationships' | 'texts'>
        | undefined = isAppend
        ? { blocks: {}, numbers: [], relationships: [], texts: [] }
        : undefined
      traverseFields({
        adapter,
        arrays: newRow.arrays,
        arraysToPush: newRow.arraysToPush,
        baseTableName,
        blocks: appended?.blocks ?? blocks,
        blocksToDelete: isAppend ? new Set() : blocksToDelete,
        columnPrefix: '',
        data: arrayRow,
        fieldPrefix: '',
        fields: field.flattenedFields,
        insideArrayOrBlock: true,
        locales: newRow.locales,
        numbers: appended?.numbers ?? numbers,
        numbersToDelete: isAppend ? [] : numbersToDelete,
        parentIsLocalized: parentIsLocalized || field.localized,
        parentTableName: arrayTableName,
        path: isAppend ? '' : `${path || ''}${field.name}.${i}.`,
        pathPrefixesToDelete,
        relationships: appended?.relationships ?? relationships,
        relationshipsToAppend: [],
        relationshipsToDelete: isAppend ? [] : relationshipsToDelete,
        row: newRow.row,
        selects: newRow.selects,
        texts: appended?.texts ?? texts,
        textsToDelete: isAppend ? [] : textsToDelete,
        withinArrayOrBlockLocale,
      })

      if (appended) {
        newRow.hasCustomOrder =
          arrayRow._order !== undefined &&
          field.flattenedFields.some(({ name }) => name === '_order')
        const pathRows = [...appended.texts, ...appended.numbers, ...appended.relationships]
        const blockRows = Object.values(appended.blocks).flat()
        if (pathRows.length || blockRows.length) {
          newRow.setAppendIndex = (index) => {
            const prefix = `${path}${field.name}.${index}.`
            for (const row of pathRows) {
              row.path = `${prefix}${row.path as string}`
            }
            for (const { row } of blockRows) {
              row._path = `${prefix}${row._path as string}`
            }
          }
          texts.push(...appended.texts)
          numbers.push(...appended.numbers)
          relationships.push(...appended.relationships)
          for (const [table, rows] of Object.entries(appended.blocks)) {
            ;(blocks[table] ??= []).push(...rows)
          }
        }
      }
      newRows.push(newRow)
    })
  }

  return newRows
}
