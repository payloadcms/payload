import type { FlattenedArrayField } from 'payload'

import { fieldShouldBeLocalized } from 'payload/shared'

import type { DrizzleAdapter } from '../../types.js'
import type { ArrayRowToInsert, RowToInsert } from './types.js'

import { isArrayOfRows } from '../../utilities/isArrayOfRows.js'
import { takePublicRowID } from './takePublicRowID.js'
import { traverseFields } from './traverseFields.js'

type ArrayWrites = Pick<
  RowToInsert,
  | 'blocks'
  | 'blocksToDelete'
  | 'numbers'
  | 'numbersToDelete'
  | 'pathPrefixesToDelete'
  | 'relationships'
  | 'relationshipsToDelete'
  | 'texts'
  | 'textsToDelete'
>

type ArrayContext = {
  adapter: DrizzleAdapter
  arrayTableName: string
  baseTableName: string
  field: FlattenedArrayField
  locale?: string
  parentIsLocalized: boolean
  withinArrayOrBlockLocale?: string
  writes: ArrayWrites
}

type Args = {
  arrayPath: string
  data: unknown
} & ArrayContext

function transformArrayRow({
  adapter,
  arrayTableName,
  baseTableName,
  data,
  field,
  index,
  locale,
  parentIsLocalized,
  path,
  publicIDs,
  withinArrayOrBlockLocale,
  writes,
}: {
  data: Record<string, unknown>
  index: number
  path: string
  publicIDs: Set<string>
} & ArrayContext): ArrayRowToInsert {
  const newRow: ArrayRowToInsert = {
    arrays: {},
    arraysToPush: {},
    locales: {},
    row: { _order: index + 1 },
    selects: {},
  }

  if (adapter.tables[arrayTableName]._uuid) {
    newRow.row._uuid = takePublicRowID({ publicIDs, row: data, tableName: arrayTableName })
  }
  if (locale) {
    newRow.locales[locale] = { _locale: locale }
    if (fieldShouldBeLocalized({ field, parentIsLocalized })) {
      newRow.row._locale = locale
    }
  }
  if (withinArrayOrBlockLocale) {
    newRow.row._locale = withinArrayOrBlockLocale
  }

  traverseFields({
    ...writes,
    adapter,
    arrays: newRow.arrays,
    arraysToPush: newRow.arraysToPush,
    baseTableName,
    columnPrefix: '',
    data,
    fieldPrefix: '',
    fields: field.flattenedFields,
    insideArrayOrBlock: true,
    locales: newRow.locales,
    parentIsLocalized: parentIsLocalized || Boolean(field.localized),
    parentTableName: arrayTableName,
    path,
    relationshipsToAppend: [],
    row: newRow.row,
    selects: newRow.selects,
    withinArrayOrBlockLocale,
  })
  return newRow
}

export function transformArray({ arrayPath, data, ...args }: Args): ArrayRowToInsert[] {
  const rows: ArrayRowToInsert[] = []
  const publicIDs = new Set<string>()
  if (isArrayOfRows(data)) {
    data.forEach((row, index) => {
      rows.push(
        transformArrayRow({ ...args, data: row, index, path: `${arrayPath}${index}.`, publicIDs }),
      )
    })
  }
  return rows
}

export function transformArrayAppend({ arrayPath, data, ...args }: Args): ArrayRowToInsert[] {
  const rows: ArrayRowToInsert[] = []
  const publicIDs = new Set<string>()
  if (!isArrayOfRows(data)) {
    return rows
  }

  data.forEach((row, index) => {
    // Child paths stay relative until the database assigns this row its position.
    const children: ArrayWrites = {
      blocks: {},
      blocksToDelete: new Set(),
      numbers: [],
      numbersToDelete: [],
      pathPrefixesToDelete: new Set(),
      relationships: [],
      relationshipsToDelete: [],
      texts: [],
      textsToDelete: [],
    }
    const newRow = transformArrayRow({
      ...args,
      data: row,
      index,
      path: '',
      publicIDs,
      writes: children,
    })
    newRow.hasCustomOrder =
      row._order !== undefined && args.field.flattenedFields.some(({ name }) => name === '_order')

    const pathRows = [...children.texts, ...children.numbers, ...children.relationships]
    const blockRows = Object.values(children.blocks).flat()
    if (pathRows.length || blockRows.length) {
      newRow.setAppendIndex = (appendIndex) => {
        const prefix = `${arrayPath}${appendIndex}.`
        for (const child of pathRows) {
          child.path = `${prefix}${child.path as string}`
        }
        for (const { row: block } of blockRows) {
          block._path = `${prefix}${block._path as string}`
        }
      }
      args.writes.texts.push(...children.texts)
      args.writes.numbers.push(...children.numbers)
      args.writes.relationships.push(...children.relationships)
      for (const [table, blocks] of Object.entries(children.blocks)) {
        ;(args.writes.blocks[table] ??= []).push(...blocks)
      }
    }
    rows.push(newRow)
  })
  return rows
}
