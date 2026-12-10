export type ArrayAppends = Record<
  string,
  {
    locales: string[]
    path: string
    rows: ArrayRowToInsert[]
  }
>

export type ArrayRowToInsert = {
  arrays: {
    [tableName: string]: ArrayRowToInsert[]
  }
  arraysToPush: ArrayAppends
  hasCustomOrder?: boolean
  locales: {
    [locale: string]: Record<string, unknown>
  }
  row: Record<string, unknown>
  selects: RowToInsert['selects']
  /** Set paths for fields stored outside the array table after the database assigns a position. */
  setAppendIndex?: (index: number) => void
}

export type BlockRowToInsert = ArrayRowToInsert

export type RelationshipToDelete = {
  itemToRemove?: any // For $remove operations - stores the item data to match
  locale?: string
  path: string
  relationTo?: string // For simple relationships - stores the relationTo field
}

export type RelationshipToAppend = {
  locale?: string
  path: string
  relationTo?: string // For polymorphic relationships
  value: any
}

export type TextToDelete = {
  locale?: string
  path: string
}

export type NumberToDelete = {
  locale?: string
  path: string
}

export type SelectToDelete = {
  locale?: string
  parent?: unknown
}

export type RowToInsert = {
  arrays: {
    [tableName: string]: ArrayRowToInsert[]
  }
  arraysToPush: ArrayAppends
  blocks: {
    [tableName: string]: BlockRowToInsert[]
  }
  blocksToDelete: Set<string>
  locales: {
    [locale: string]: Record<string, unknown>
  }
  numbers: Record<string, unknown>[]
  numbersToDelete: NumberToDelete[]
  /**
   * Path prefixes (ex: `myArray.`) whose `_rels`, `_texts` and `_numbers` rows must all be deleted
   * before the incoming rows are inserted.
   *
   * Array rows themselves are wiped and rewritten by `_parentID`, but path-keyed rows are only
   * deleted for the exact paths the new data writes. Without a prefix delete, rows sitting at an
   * index the new data no longer occupies survive the write and get adopted by whichever array row
   * later takes that index.
   */
  pathPrefixesToDelete: Set<string>
  relationships: Record<string, unknown>[]
  relationshipsToAppend: RelationshipToAppend[]
  relationshipsToDelete: RelationshipToDelete[]
  row: Record<string, unknown>
  selects: {
    [tableName: string]: Record<string, unknown>[]
  }
  selectsToDelete: {
    [tableName: string]: SelectToDelete[]
  }
  texts: Record<string, unknown>[]
  textsToDelete: TextToDelete[]
}
