import type {
  Column,
  ColumnBaseConfig,
  ColumnDataType,
  DrizzleConfig,
  ExtractTablesWithRelations,
  Relation,
  Relations,
  SQL,
  TableRelationalConfig,
} from 'drizzle-orm'
import type { LibSQLDatabase } from 'drizzle-orm/libsql'
import type { NodePgDatabase, NodePgQueryResultHKT } from 'drizzle-orm/node-postgres'
import type {
  PgColumn,
  PgTable,
  PgTransaction,
  Precision,
  UpdateDeleteAction,
} from 'drizzle-orm/pg-core'
import type { SQLiteColumn, SQLiteTable, SQLiteTransaction } from 'drizzle-orm/sqlite-core'
import type { Result } from 'drizzle-orm/sqlite-core/session'
import type {
  BaseDatabaseAdapter,
  FlattenedField,
  MigrationData,
  Operator,
  Payload,
  PayloadRequest,
} from 'payload'

import type { BuildQueryJoinAliases } from './queries/buildQuery.js'

export { BuildQueryJoinAliases }

import type { ResultSet } from '@libsql/client'
import type { DrizzleSnapshotJSON } from 'drizzle-kit/api'
import type { SQLiteRaw } from 'drizzle-orm/sqlite-core/query-builders/raw'
import type { QueryResult } from 'pg'

import type { DrizzleResolvedOperator, Operators } from './queries/operatorMap.js'
import type { convertPathToJSONTraversal } from './sqlite/createJSONQuery/convertPathToJSONTraversal.js'

export type PostgresDB = NodePgDatabase<Record<string, unknown>>

export type SQLiteDB = LibSQLDatabase<
  Record<string, GenericRelation | GenericTable> & Record<string, unknown>
>

export type GenericPgColumn = PgColumn<
  ColumnBaseConfig<ColumnDataType, string>,
  Record<string, unknown>
>

export type GenericColumns<T> = {
  [x: string]: T
}

type GenericPgTable = PgTable<{
  columns: GenericColumns<GenericPgColumn>
  dialect: string
  name: string
  schema: undefined
}>

type GenericSQLiteTable = SQLiteTable<{
  columns: GenericColumns<SQLiteColumn>
  dialect: string
  name: string
  schema: undefined
}>

export type GenericColumn = GenericPgColumn | SQLiteColumn

export type GenericTable = GenericPgTable | GenericSQLiteTable

export type GenericRelation = Relations<string, Record<string, Relation<string>>>

export type TransactionSQLite = SQLiteTransaction<
  'async',
  Result<'async', unknown>,
  Record<string, unknown>,
  { tsName: TableRelationalConfig }
>
export type TransactionPg = PgTransaction<
  NodePgQueryResultHKT,
  Record<string, unknown>,
  ExtractTablesWithRelations<Record<string, unknown>>
>

export type DrizzleTransaction = TransactionPg | TransactionSQLite

export type CountDistinct = (args: {
  column?: PgColumn<any> | SQLiteColumn<any>
  db: DrizzleTransaction | LibSQLDatabase | PostgresDB
  joins: BuildQueryJoinAliases
  tableName: string
  where: SQL
}) => Promise<number>

export type DeleteWhere = (args: {
  db: DrizzleTransaction | LibSQLDatabase | PostgresDB
  tableName: string
  where: SQL
}) => Promise<void>

export type DropDatabase = (args: { adapter: DrizzleAdapter }) => Promise<void>

export type Execute<T> = (args: {
  db?: DrizzleTransaction | LibSQLDatabase | PostgresDB
  drizzle?: LibSQLDatabase | PostgresDB
  raw?: string
  sql?: SQL<unknown>
}) =>
  | Promise<QueryResult<Record<string, T>>>
  | SQLiteRaw<Promise<{ rows: T[] }>>
  | SQLiteRaw<ResultSet>

export type Insert = (args: {
  db: DrizzleTransaction | LibSQLDatabase | PostgresDB
  onConflictDoUpdate?: unknown
  /** Return storage rows in input order when the caller cannot distinguish their positions. */
  returningInOrder?: boolean
  tableName: string
  values: Record<string, unknown> | Record<string, unknown>[]
}) => Promise<Record<string, unknown>[]>

export type RequireDrizzleKit = () => Promise<{
  generateDrizzleJson: (
    args: Record<string, unknown>,
  ) => DrizzleSnapshotJSON | Promise<DrizzleSnapshotJSON>
  generateMigration: (prev: DrizzleSnapshotJSON, cur: DrizzleSnapshotJSON) => Promise<string[]>
  pushSchema: (
    schema: Record<string, unknown>,
    drizzle: DrizzleAdapter['drizzle'],
    filterSchema?: string[],
    tablesFilter?: string[],
    extensionsFilter?: string[],
  ) => Promise<{ apply; hasDataLoss; warnings }>
  upSnapshot?: (snapshot: Record<string, unknown>) => DrizzleSnapshotJSON
}>

export type Migration = {
  down: ({
    db,
    payload,
    req,
  }: {
    db?: DrizzleTransaction | LibSQLDatabase<Record<string, never>> | PostgresDB
    payload: Payload
    req: PayloadRequest
  }) => Promise<void>
  up: ({
    db,
    payload,
    req,
  }: {
    db?: DrizzleTransaction | LibSQLDatabase | PostgresDB
    payload: Payload
    req: PayloadRequest
  }) => Promise<void>
} & MigrationData

export type CreateJSONQueryArgs = {
  column?: Column | string
  operator: string
  pathSegments: string[]
  rawColumn?: SQL<unknown>
  table?: string
  treatAsArray?: string[]
  treatRootAsArray?: boolean
  value: boolean | number | number[] | string | string[]
}

/**
 * Abstract relation link
 */
export type RawRelation =
  | {
      fields: { name: string; table: string }[]
      references: string[]
      relationName?: string
      to: string
      type: 'one'
    }
  | {
      relationName?: string
      to: string
      type: 'many'
    }

/**
 * Abstract SQL table that later gets converted by database specific implementation to Drizzle
 */
export type RawTable = {
  columns: Record<string, RawColumn>
  foreignKeys?: Record<string, RawForeignKey>
  indexes?: Record<string, RawIndex>
  name: string
  /** Locale columns whose values must match generated keys on the parent row. */
  parentFilenameIndexColumns?: string[]
}

export type RawTableKind = 'companion' | 'field' | 'root'

/**
 * Abstract SQL foreign key that later gets converted by database specific implementation to Drizzle
 */
export type RawForeignKey = {
  columns: string[]
  foreignColumns: { name: string; table: string }[]
  name: string
  onDelete?: UpdateDeleteAction
  onUpdate?: UpdateDeleteAction
}

/**
 * Abstract SQL index that later gets converted by database specific implementation to Drizzle
 */
export type RawIndex = {
  /** Emit a UNIQUE constraint with the table so foreign keys can reference it. */
  constraint?: boolean
  name: string
  on: string | string[]
  unique?: boolean
}

/**
 * Abstract SQL column that later gets converted by database specific implementation to Drizzle
 */
export type BaseRawColumn = {
  default?: any
  generatedAs?: string
  name: string
  notNull?: boolean
  primaryKey?: boolean
  reference?: {
    name: string
    onDelete: UpdateDeleteAction
    table: string
  }
}

/**
 * Postgres: native timestamp type
 * SQLite: text column, defaultNow achieved through strftime('%Y-%m-%dT%H:%M:%fZ', 'now'). withTimezone/precision have no any effect.
 */
export type TimestampRawColumn = {
  defaultNow?: boolean
  mode: 'date' | 'string'
  precision: Precision
  type: 'timestamp'
  withTimezone?: boolean
} & BaseRawColumn

/**
 * Postgres: native UUID type and db lavel defaultRandom
 * SQLite: text type and defaultRandom in the app level
 */
export type UUIDRawColumn = {
  defaultRandom?: boolean
  /** App-side UUID v7 default (Postgres & SQLite); mutually exclusive with defaultRandom in practice */
  defaultV7?: boolean
  type: 'uuid'
} & BaseRawColumn

/**
 * Accepts either `locale: true` to have options from locales or `options` string array
 * Postgres: native enums
 * SQLite: text column with checks.
 */
export type EnumRawColumn = (
  | {
      enumName: string
      options: string[]
      type: 'enum'
    }
  | {
      locale: true
      type: 'enum'
    }
) &
  BaseRawColumn

export type IntegerRawColumn = {
  /**
   * SQLite only.
   * Enable [AUTOINCREMENT](https://www.sqlite.org/autoinc.html) for primary key to ensure that the same ID cannot be reused from previously deleted rows.
   */
  autoIncrement?: boolean
  type: 'integer'
} & BaseRawColumn

export type VectorRawColumn = {
  dimensions?: number
  type: 'vector'
} & BaseRawColumn

export type HalfVecRawColumn = {
  dimensions?: number
  type: 'halfvec'
} & BaseRawColumn

export type SparseVecRawColumn = {
  dimensions?: number
  type: 'sparsevec'
} & BaseRawColumn

export type BinaryVecRawColumn = {
  dimensions?: number
  type: 'bit'
} & BaseRawColumn

export type RawColumn =
  | ({
      type: 'boolean' | 'geometry' | 'jsonb' | 'numeric' | 'serial' | 'text' | 'varchar'
    } & BaseRawColumn)
  | BinaryVecRawColumn
  | EnumRawColumn
  | HalfVecRawColumn
  | IntegerRawColumn
  | SparseVecRawColumn
  | TimestampRawColumn
  | UUIDRawColumn
  | VectorRawColumn

export type IDType = 'integer' | 'numeric' | 'text' | 'uuid' | 'varchar'

export type SetColumnID = (args: {
  adapter: DrizzleAdapter
  columns: Record<string, RawColumn>
  fields: FlattenedField[]
}) => IDType

export type ColumnToCodeConverter = (args: {
  adapter: DrizzleAdapter
  addEnum: (name: string, options: string[]) => void
  addImport: (from: string, name: string) => void
  circularEdges?: Set<string>
  column: RawColumn
  locales?: string[]
  tableKey: string
}) => string

export type BuildDrizzleTable<T extends DrizzleAdapter = DrizzleAdapter> = (args: {
  adapter: T
  locales: string[]
  rawTable: RawTable
}) => void

export type BlocksToJsonBlockToMigrate = {
  data: Record<string, unknown> | Record<string, unknown>[]
  fieldAccessor: (number | string)[]
}

export interface BaseBlocksToJsonEntityToMigrate {
  blocks: BlocksToJsonBlockToMigrate[]
  originalData: Record<string, any>
}

export interface CollectionOrVersionBlocksToJsonEntityToMigrate extends BaseBlocksToJsonEntityToMigrate {
  id: number | string
  slug: string
  type: 'collection' | 'collectionVersion' | 'globalVersion'
}

export interface GlobalBlocksToJsonEntityToMigrate extends BaseBlocksToJsonEntityToMigrate {
  slug: string
  type: 'global'
}

export type BlocksToJsonEntityToMigrate =
  | CollectionOrVersionBlocksToJsonEntityToMigrate
  | GlobalBlocksToJsonEntityToMigrate

export interface BlocksToJsonMigrator {
  collectAndSaveEntitiesToBatches(
    req: PayloadRequest,
    options?: {
      batchSize?: number
    },
  ): Promise<void>
  getMigrationStatements(): Promise<{
    statements: string
    writeDrizzleSnapshot(filePath: string): void
  }>
  migrateEntitiesFromTempFolder(
    req: PayloadRequest,
    options?: {
      clearBatches?: boolean
    },
  ): Promise<void>
  setTempFolder(tempFolderPath: string): void
  updatePayloadConfigFile(): Promise<void>
}

/**
 * The information passed to a query-operator handler for one user-facing leaf comparison.
 */
export type DrizzleOperatorHandlerContext = {
  adapter: DrizzleAdapter
  column: Column | SQL
  field: FlattenedField
  locale?: string
  /** The operator supplied by the Payload query, before any adapter conversions. */
  originalOperator: Operator
  path: string
  /** The operator actually sent to the database after Payload's existing conversions. */
  resolvedOperator: DrizzleResolvedOperator
  storage: 'column'
  value: unknown
}

/**
 * Transforms the column and/or value of a matching operator before the default (or replacement)
 * comparison runs. Multiple matching transform handlers compose in configuration order.
 */
export type DrizzleOperandTransformHandler = {
  build?: never
  /** Restricts the handler to these Payload field types. Omit to match every field type. */
  fieldTypes?: FlattenedField['type'][]
  name: string
  operators: DrizzleResolvedOperator[]
  transformOperands: (context: DrizzleOperatorHandlerContext) => {
    column: Column | SQL
    value: unknown
  }
}

/**
 * Replaces the default comparison for a matching operator entirely. Runs after every matching
 * `transformOperands` handler has already run.
 */
export type DrizzleOperatorReplacementHandler = {
  build: (context: DrizzleOperatorHandlerContext) => SQL
  /** Restricts the handler to these Payload field types. Omit to match every field type. */
  fieldTypes?: FlattenedField['type'][]
  name: string
  operators: DrizzleResolvedOperator[]
  transformOperands?: never
}

export type DrizzleOperatorHandler =
  | DrizzleOperandTransformHandler
  | DrizzleOperatorReplacementHandler

export type DrizzleQueryConfig = {
  operatorHandlers?: DrizzleOperatorHandler[]
}

export interface DrizzleAdapter extends BaseDatabaseAdapter {
  blocksAsJSON?: boolean
  blocksToJsonMigrator?: BlocksToJsonMigrator
  convertPathToJSONTraversal?: typeof convertPathToJSONTraversal
  countDistinct: CountDistinct
  createJSONQuery: (args: CreateJSONQueryArgs) => string
  defaultDrizzleSnapshot: Record<string, unknown>
  deleteWhere: DeleteWhere
  drizzle: LibSQLDatabase | PostgresDB
  dropDatabase: DropDatabase
  enums?: never | Record<string, unknown>
  execute: Execute<unknown>
  features: {
    json?: boolean
  }
  /**
   * An object keyed on each table, with a key value pair where the constraint name is the key, followed by the dot-notation field name
   * Used for returning properly formed errors from unique fields
   */
  fieldConstraints: Record<string, Record<string, string>>

  foreignKeys: Set<string>
  idType: 'serial' | 'uuid' | 'uuidv7'
  indexes: Set<string>
  initializing: Promise<void>
  insert: Insert
  /**
   * Timestamp (ms) of the last write operation. When read replicas are configured,
   * reads within `readReplicasAfterWriteInterval` ms of this timestamp are routed to the
   * primary to guarantee read-after-write consistency.
   */
  lastWriteTimestamp?: number
  limitedBoundParameters?: boolean
  localesSuffix?: string
  logger: DrizzleConfig['logger']
  operatorHandlers: DrizzleOperatorHandler[]
  operators: Operators
  /**
   * When read replicas are configured, holds the unwrapped primary drizzle instance
   * (before withReplicas wrapping). Used for reads that are part of write operations
   * to avoid replication lag.
   */
  primaryDrizzle?: PostgresDB
  push: boolean
  rawRelations: Record<string, Record<string, RawRelation>>
  /**
   * What each table in `rawTables` was built for while the schema is built: a collection or global
   * (`root`), an array, block or `hasMany` select field (`field`), or a `_rels`, `_texts`,
   * `_numbers` or `_locales` table of its parent (`companion`).
   * @internal
   */
  rawTableKinds?: Map<string, RawTableKind>
  rawTables: Record<string, RawTable>
  /**
   * How long (ms) after a write to route reads to the primary instead of a
   * read replica. Avoids stale reads caused by replication lag.
   * @default 2000
   */
  readReplicasAfterWriteInterval: number

  rejectInitializing: () => void
  relations: Record<string, GenericRelation>
  relationshipsSuffix?: string
  requireDrizzleKit: RequireDrizzleKit
  resolveInitializing: () => void

  schema: Record<string, unknown>

  schemaName?: string
  sessions: {
    [id: string]: {
      db: DrizzleTransaction
      reject: () => Promise<void>
      resolve: () => Promise<void>
    }
  }
  /**
   * Table names used by two tables when neither is a companion table, such as two arrays whose
   * names convert to the same snake_case name. The later table replaces the earlier one, as it
   * always has, and Payload warns about these names.
   * @internal
   */
  sharedTableNames?: Set<string>
  /**
   * Array and `hasMany` select table names that turned out to equal a companion table of their
   * parent (`_rels`, `_texts`, `_numbers`, `_locales`) while the schema was built. The schema is
   * then built again with the names from `subTableNameReplacements`, until no new clashes are found.
   * @internal
   */
  subTableNameClashes?: Set<string>
  /**
   * Maps each name in `subTableNameClashes` to a name no other table uses or starts with.
   * Kept across builds; `createTableName` uses it on every build after the first.
   * @internal
   */
  subTableNameReplacements?: Map<string, string>
  tableNameMap: Map<string, string>
  tables: Record<string, any>
  transactionOptions: unknown
  versionsSuffix?: string
}

export type RelationMap = Map<
  string,
  {
    localized: boolean
    relationName?: string
    target: string
    type: 'many' | 'one'
  }
>
