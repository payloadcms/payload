export type RowIDColumn = {
  [key: string]: unknown
  default?: unknown
  name: string
  primaryKey?: boolean
  type: string
}

export type RowIDTable = {
  [key: string]: unknown
  columns: Record<string, RowIDColumn>
  compositePrimaryKeys?: Record<string, unknown>
  foreignKeys: Record<
    string,
    {
      [key: string]: unknown
      columnsFrom: string[]
      columnsTo: string[]
      schemaTo?: string
      tableFrom: string
      tableTo: string
    }
  >
  indexes: Record<
    string,
    {
      columns: ({ expression: string; isExpression: boolean } | string)[]
      isUnique: boolean
      name: string
      where?: string
    }
  >
  name: string
  schema?: string
  uniqueConstraints?: Record<string, unknown>
}

export type RowIDSnapshot = {
  [key: string]: unknown
  dialect: string
  sequences?: Record<string, { name: string; schema?: string }>
  tables: Record<string, RowIDTable>
  views?: Record<string, { name: string; schema?: string }>
}

export type RowIDMigrationPlan = {
  createStatements: string[]
  dialect: 'postgresql' | 'sqlite'
  idType: 'number' | 'uuid' | 'uuidv7'
  indexStatements: string[]
  tables: {
    columns: string[]
    conversion?: {
      newType: string
      oldType: string
    }
    foreignKeys: { column: string; target: string }[]
    key: string
    knownIndexes: string[]
    mapping: string
    name: string
    schema?: string
    serialColumns: string[]
    temporary: string
  }[]
}
