import type { FlattenedBlock, FlattenedBlocksField } from 'payload'

import { APIError } from 'payload'
import { fieldShouldBeLocalized } from 'payload/shared'
import toSnakeCase from 'to-snake-case'

import type { DrizzleAdapter } from '../../types.js'
import type {
  BlockRowToInsert,
  NumberToDelete,
  RelationshipToDelete,
  RowToInsert,
  TextToDelete,
} from './types.js'

import { resolveBlockTableName } from '../../utilities/validateExistingBlockIsIdentical.js'
import { traverseFields } from './traverseFields.js'

type Args = {
  adapter: DrizzleAdapter
  baseTableName: string
  blocks: {
    [blockType: string]: BlockRowToInsert[]
  }
  blocksToDelete: Set<string>
  data: Record<string, unknown>[]
  field: FlattenedBlocksField
  locale?: string
  numbers: Record<string, unknown>[]
  numbersToDelete: NumberToDelete[]
  parentIsLocalized: boolean
  path: string
  pathPrefixesToDelete: RowToInsert['pathPrefixesToDelete']
  relationships: Record<string, unknown>[]
  relationshipsToDelete: RelationshipToDelete[]
  selects: {
    [tableName: string]: Record<string, unknown>[]
  }
  selectsToDelete: RowToInsert['selectsToDelete']
  texts: Record<string, unknown>[]
  textsToDelete: TextToDelete[]
  /**
   * Set to a locale code if this set of fields is traversed within a
   * localized array or block field
   */
  withinArrayOrBlockLocale?: string
}
export const transformBlocks = ({
  adapter,
  baseTableName,
  blocks,
  blocksToDelete,
  data,
  field,
  locale,
  numbers,
  numbersToDelete,
  parentIsLocalized,
  path,
  pathPrefixesToDelete,
  relationships,
  relationshipsToDelete,
  selects,
  selectsToDelete,
  texts,
  textsToDelete,
  withinArrayOrBlockLocale,
}: Args) => {
  data.forEach((blockRow, i) => {
    if (typeof blockRow.blockType !== 'string') {
      return
    }

    const fieldBlock = field.blocks.find((block) =>
      typeof block === 'string' ? block === blockRow.blockType : block.slug === blockRow.blockType,
    )
    const registeredBlocks: Record<string, FlattenedBlock | undefined> = adapter.payload.blocks
    const matchedBlock: FlattenedBlock | undefined =
      typeof fieldBlock === 'string' ? registeredBlocks[fieldBlock] : fieldBlock

    if (!matchedBlock) {
      return
    }
    const blockType = toSnakeCase(blockRow.blockType)

    const newRow: BlockRowToInsert = {
      arrays: {},
      arraysToPush: {},
      locales: {},
      row: {
        _order: i + 1,
        _path: `${path}${field.name}`,
      },
    }

    if (fieldShouldBeLocalized({ field, parentIsLocalized }) && locale) {
      newRow.row._locale = locale
    }
    if (withinArrayOrBlockLocale) {
      newRow.row._locale = withinArrayOrBlockLocale
    }

    const blockTableName = resolveBlockTableName(
      matchedBlock,
      adapter.tableNameMap.get(`${baseTableName}_blocks_${blockType}`),
    )

    if (!blocks[blockTableName]) {
      blocks[blockTableName] = []
    }

    const hasUUID = adapter.tables[blockTableName]._uuid

    // If we have declared a _uuid field on arrays,
    // that means the ID has to be unique,
    // and our ids within arrays are not unique.
    // So move the ID to a uuid field for storage
    // and allow the database to generate a serial id automatically
    if (hasUUID) {
      if (blockRow.id === null || blockRow.id === undefined) {
        throw new APIError('Array and block rows require a public ID.', 400)
      }
      newRow.row._uuid = blockRow.id
      delete blockRow.id
    }

    traverseFields({
      adapter,
      arrays: newRow.arrays,
      arraysToPush: newRow.arraysToPush,
      baseTableName,
      blocks,
      blocksToDelete,
      columnPrefix: '',
      data: blockRow,
      fieldPrefix: '',
      fields: matchedBlock.flattenedFields,
      insideArrayOrBlock: true,
      locales: newRow.locales,
      numbers,
      numbersToDelete,
      parentIsLocalized: parentIsLocalized || field.localized,
      parentTableName: blockTableName,
      path: `${path || ''}${field.name}.${i}.`,
      pathPrefixesToDelete,
      relationships,
      relationshipsToAppend: [],
      relationshipsToDelete,
      row: newRow.row,
      selects,
      selectsToDelete,
      texts,
      textsToDelete,
      withinArrayOrBlockLocale,
    })

    blocks[blockTableName].push(newRow)
  })
}
