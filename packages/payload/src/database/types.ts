import type { TypeWithID } from '../collections/config/types.js'
import type { CollectionSlug, GlobalSlug, Job } from '../index.js'
import type {
  Document,
  JoinQuery,
  JsonObject,
  Payload,
  PayloadRequest,
  SelectType,
  Sort,
  Where,
} from '../types/index.js'
import type { TypeWithVersion } from '../versions/types.js'

export type { TypeWithVersion }

export interface BaseDatabaseAdapter {
  allowIDOnCreate?: boolean
  /**
   * Process ordered create, update, and delete operations in bounded batches.
   */
  batchProcessing: BatchProcessing
  /**
   * Start a transaction, requiring commitTransaction() to be called for any changes to be made.
   * @returns an identifier for the transaction or null if one cannot be established
   */
  beginTransaction: BeginTransaction
  /**
   * When true, bulk operations will process documents one at a time
   * in separate transactions instead of all at once in a single transaction.
   * Useful for avoiding transaction limitations with large datasets.
   *
   * @default false
   */
  bulkOperationsSingleTransaction?: boolean

  /**
   * Persist the changes made since the start of the transaction.
   */
  commitTransaction: CommitTransaction

  /**
   * Open the connection to the database
   */
  connect?: Connect
  /**
   * Copy one stored collection document without running Local API operations.
   */
  copy: Copy
  count: Count
  countGlobalVersions: CountGlobalVersions
  countVersions: CountVersions

  create: Create

  createGlobal: CreateGlobal

  createGlobalVersion: CreateGlobalVersion
  /**
   * Output a migration file
   */
  createMigration: CreateMigration

  createVersion: CreateVersion

  /**
   * Specify if the ID is a text or number field by default within this database adapter.
   */
  defaultIDType: 'number' | 'text'

  /**
   * Removes a branch's copy of a global, so the branch reads through to `main` again.
   *
   * Optional because it exists only for branching: globals are singletons, so no other
   * part of Payload ever deletes one. Storage differs too much to do this generically —
   * Mongo keeps every global in one discriminated collection, Drizzle gives each its own
   * table — which is the same reason the branch-aware upsert lives in the adapters.
   */
  deleteBranchGlobal?: DeleteBranchGlobal

  deleteMany: DeleteMany

  deleteOne: DeleteOne
  deleteVersions: DeleteVersions

  /**
   * Terminate the connection with the database
   */
  destroy?: Destroy

  find: Find

  findDistinct: FindDistinct

  /** Read document locks using the adapter's transaction visibility rules. */
  findDocumentLocks?: Find

  findGlobal: FindGlobal

  findGlobalVersions: FindGlobalVersions

  findOne: FindOne

  findVersions: FindVersions

  generateSchema?: GenerateSchema

  /**
   * Perform startup tasks required to interact with the database such as building Schema and models
   */
  init?: Init

  /**
   * Run any migration up functions that have not yet been performed and update the status
   */
  migrate: (args?: {
    forceAcceptWarning?: boolean
    migrations?: Migration[]
    shouldPrompt?: boolean
  }) => Promise<MigrationResult | void>
  /**
   * Run any migration down functions that have been performed
   */
  migrateDown: () => Promise<MigrationResult | void>

  /**
   * Drop the current database and run all migrate up functions
   */
  migrateFresh: (args: {
    forceAcceptWarning?: boolean
    shouldPrompt?: boolean
  }) => Promise<MigrationResult | void>
  /**
   * Run all migration down functions before running up
   */
  migrateRefresh: () => Promise<MigrationResult | void>
  /**
   * Run all migrate down functions
   */
  migrateReset: () => Promise<MigrationResult | void>
  /**
   * Read the current state of migrations and output the result to show which have been run
   */
  migrateStatus: () => Promise<MigrationStatus[] | void>

  /**
   * Path to read and write migration files from
   */
  migrationDir: string

  /**
   * The name of the database adapter
   */
  name: string
  /**
   * Full package name of the database adapter
   *
   * @example @payloadcms/db-postgres
   */
  packageName: string
  /**
   * reference to the instance of payload
   */
  payload: Payload

  queryDrafts: QueryDrafts

  /**
   * Abort any changes since the start of the transaction.
   */
  rollbackTransaction: RollbackTransaction

  /**
   * A key-value store of all sessions open (used for transactions)
   */
  sessions?: {
    [id: string]: unknown
  }

  /**
   * Updates a global that exists. If the global doesn't exist yet, this will not work - you should use `createGlobal` instead.
   */
  updateGlobal: UpdateGlobal

  updateGlobalVersion: UpdateGlobalVersion

  updateJobs: UpdateJobs

  updateMany: UpdateMany

  updateOne: UpdateOne
  updateVersion: UpdateVersion
  upsert: Upsert
  /** Atomically registers the first write to a global on a branch. */
  upsertBranchGlobalChange?: UpsertBranchGlobalChange
}

export type Init = () => Promise<void> | void

type ConnectArgs = {
  hotReload: boolean
}

export type Connect = (args?: ConnectArgs) => Promise<void>

export type Destroy = () => Promise<void>

export type BatchProcessingOperation =
  | {
      args: WithoutRequest<CreateArgs>
      operation: 'create'
    }
  | {
      args: WithoutRequest<DeleteOneArgs>
      operation: 'deleteOne'
    }
  | {
      args: WithoutRequest<UpdateOneArgs>
      operation: 'updateOne'
    }

type WithoutRequest<T> = T extends unknown ? Omit<T, 'req'> : never

export type BatchProcessingResult = {
  index: number
  operation: BatchProcessingOperation['operation']
} & (
  | {
      document?: Document
      documentID: number | string
      status: 'succeeded'
    }
  | {
      error: unknown
      status: 'failed'
    }
  | {
      status: 'noMatch'
    }
  | {
      status: 'unattempted'
    }
)

export type BatchProcessingArgs = {
  batchSize?: number
  operations: BatchProcessingOperation[]
  req?: Partial<PayloadRequest>
  shouldContinueOnError?: boolean
}

export type BatchProcessing = (
  this: BaseDatabaseAdapter,
  args: BatchProcessingArgs,
) => Promise<BatchProcessingResult[]>

export type CopyArgs = {
  collection: CollectionSlug
  /**
   * Top-level field values that replace values from the source document.
   * Custom-ID collections require an `id` that matches the configured ID type.
   */
  data?: Record<string, unknown>
  req?: Partial<PayloadRequest>
  /** Selects the stored source document. */
  where: Where
}

export type Copy = (this: BaseDatabaseAdapter, args: CopyArgs) => Promise<Document>

export type CreateMigration = (args: {
  file?: string
  forceAcceptWarning?: boolean
  migrationName?: string
  payload: Payload
  /** Set to false when the caller cannot answer interactive prompts. */
  shouldPrompt?: boolean
  /**
   * Skips the prompt asking to create empty migrations
   */
  skipEmpty?: boolean
}) => CreateMigrationResult | Promise<CreateMigrationResult | void> | void

export type CreateMigrationResult = {
  created: boolean
  path?: string
}

export type MigrationResult = {
  batch?: number
  cancelled?: true
  migrated: string[]
  rolledBack: string[]
}

export type MigrationStatus = {
  batch?: number
  name: string
  ran: boolean
}

export type Transaction = (
  callback: () => Promise<void>,
  options?: Record<string, unknown>,
) => Promise<void>

export type BeginTransaction = (
  options?: Record<string, unknown>,
) => Promise<null | number | string>

export type RollbackTransaction = (id: number | Promise<number | string> | string) => Promise<void>

export type CommitTransaction = (id: number | Promise<number | string> | string) => Promise<void>

export type QueryDraftsArgs = {
  /**
   * Branch to scope this operation to. `false` bypasses branching entirely,
   * for the merge engine and cross-branch reads.
   */
  branch?: false | string
  collection: CollectionSlug
  joins?: JoinQuery
  limit?: number
  locale?: string
  page?: number
  pagination?: boolean
  req?: Partial<PayloadRequest>
  select?: SelectType
  sort?: Sort
  where?: Where
}

export type QueryDrafts = <T = TypeWithID>(args: QueryDraftsArgs) => Promise<PaginatedDocs<T>>

export type FindOneArgs = {
  /**
   * Branch to scope this operation to. `false` bypasses branching entirely,
   * for the merge engine and cross-branch reads.
   */
  branch?: false | string
  collection: CollectionSlug
  draftsEnabled?: boolean
  joins?: JoinQuery
  locale?: string
  req?: Partial<PayloadRequest>
  select?: SelectType
  where?: Where
}

export type FindOne = <T extends TypeWithID>(args: FindOneArgs) => Promise<null | T>

export type FindArgs = {
  /**
   * Branch to scope this operation to. `false` bypasses branching entirely,
   * for the merge engine and cross-branch reads.
   */
  branch?: false | string
  collection: CollectionSlug
  draftsEnabled?: boolean
  joins?: JoinQuery
  /** Setting limit to 1 is equal to the previous Model.findOne(). Setting limit to 0 disables the limit */
  limit?: number
  locale?: string
  page?: number
  pagination?: boolean
  projection?: Record<string, unknown>
  req?: Partial<PayloadRequest>
  select?: SelectType
  /**
   * @deprecated This parameter is going to be removed in the next major version. Use page instead.
   */
  skip?: number
  sort?: Sort
  versions?: boolean
  where?: Where
}

export type Find = <T = TypeWithID>(args: FindArgs) => Promise<PaginatedDocs<T>>

export type CountArgs = {
  /**
   * Branch to scope this operation to. `false` bypasses branching entirely,
   * for the merge engine and cross-branch reads.
   */
  branch?: false | string
  collection: CollectionSlug
  locale?: string
  req?: Partial<PayloadRequest>
  where?: Where
}

export type Count = (args: CountArgs) => Promise<{ totalDocs: number }>

export type CountVersions = (args: CountArgs) => Promise<{ totalDocs: number }>

export type CountGlobalVersionArgs = {
  /** Branch to scope this operation to. `false` bypasses branching entirely. */
  branch?: false | string
  global: string
  locale?: string
  req?: Partial<PayloadRequest>
  where?: Where
}

export type CountGlobalVersions = (args: CountGlobalVersionArgs) => Promise<{ totalDocs: number }>

type BaseVersionArgs = {
  /**
   * Branch to scope this operation to. `false` bypasses branching entirely.
   */
  branch?: false | string
  limit?: number
  locale?: string
  page?: number
  pagination?: boolean
  req?: Partial<PayloadRequest>
  select?: SelectType
  /**
   * @deprecated This parameter is going to be removed in the next major version. Use page instead.
   */
  skip?: number
  sort?: Sort
  versions?: boolean
  where?: Where
}

export type FindVersionsArgs = {
  collection: CollectionSlug
} & BaseVersionArgs

export type FindVersions = <T = JsonObject>(
  args: FindVersionsArgs,
) => Promise<PaginatedDocs<TypeWithVersion<T>>>

export type FindGlobalVersionsArgs = {
  global: GlobalSlug
} & BaseVersionArgs

export type FindGlobalArgs = {
  /**
   * Branch to scope this operation to. `false` bypasses branching entirely.
   */
  branch?: false | string
  locale?: string
  req?: Partial<PayloadRequest>
  select?: SelectType
  slug: string
  where?: Where
}

export type UpdateGlobalVersionArgs<T extends JsonObject = JsonObject> = {
  global: GlobalSlug
  locale?: string
  /**
   * Additional database adapter specific options to pass to the query
   */
  options?: Record<string, unknown>
  req?: Partial<PayloadRequest>
  /**
   * If true, returns the updated documents
   *
   * @default true
   */
  returning?: boolean
  select?: SelectType
  versionData: {
    createdAt?: string
    latest?: boolean
    parent?: number | string
    publishedLocale?: string
    updatedAt?: string
    version: T
  }
} & (
  | {
      id: number | string
      where?: never
    }
  | {
      id?: never
      where: Where
    }
)

/**
 * @todo type as Promise<TypeWithVersion<T> | null> in 4.0
 */
export type UpdateGlobalVersion = <T extends JsonObject = JsonObject>(
  args: UpdateGlobalVersionArgs<T>,
) => Promise<TypeWithVersion<T>>

export type FindGlobal = <T extends Record<string, unknown> = any>(
  args: FindGlobalArgs,
) => Promise<T>

export type CreateGlobalArgs<T extends Record<string, unknown> = any> = {
  data: T
  req?: Partial<PayloadRequest>
  /**
   * If true, returns the updated documents
   *
   * @default true
   */
  returning?: boolean
  slug: string
}
export type CreateGlobal = <T extends Record<string, unknown> = any>(
  args: CreateGlobalArgs<T>,
) => Promise<T>

export type UpdateGlobalArgs<T extends Record<string, unknown> = any> = {
  /**
   * Branch to scope this operation to. `false` bypasses branching entirely.
   */
  branch?: false | string
  /**
   * Fields to apply if a concurrent first branch write already inserted the branch row.
   */
  branchConflictData?: T
  data: T
  /** A restored snapshot replaces localized values, including locales absent from the version. */
  isRestoringVersion?: boolean
  /**
   * Additional database adapter specific options to pass to the query
   */
  options?: Record<string, unknown>
  req?: Partial<PayloadRequest>
  /**
   * If true, returns the updated documents
   *
   * @default true
   */
  returning?: boolean
  select?: SelectType
  slug: string
}
/**
 * @todo type as Promise<T | null> in 4.0
 */
export type UpdateGlobal = <T extends Record<string, unknown> = any>(
  args: UpdateGlobalArgs<T>,
) => Promise<T>
// export type UpdateOne = (args: UpdateOneArgs) => Promise<Document>

export type FindGlobalVersions = <T = JsonObject>(
  args: FindGlobalVersionsArgs,
) => Promise<PaginatedDocs<TypeWithVersion<T>>>

export type DeleteVersionsArgs = {
  collection?: CollectionSlug
  globalSlug?: GlobalSlug
  locale?: string
  req?: Partial<PayloadRequest>
  sort?: {
    [key: string]: string
  }
  where: Where
}

export type CreateVersionArgs<T extends JsonObject = JsonObject> = {
  autosave: boolean
  collectionSlug: CollectionSlug
  createdAt: string
  /** ID of the parent document for which the version should be created for */
  parent: number | string
  publishedLocale?: string
  req?: Partial<PayloadRequest>
  /**
   * If true, returns the updated documents
   *
   * @default true
   */
  returning?: boolean
  select?: SelectType
  /**
   * If provided, the snapshot will be created
   * after a version is created (not during autosave)
   */
  snapshot?: true
  updatedAt: string
  versionData: T
}

export type CreateVersion = <T extends JsonObject = JsonObject>(
  args: CreateVersionArgs<T>,
) => Promise<TypeWithVersion<T>>

export type CreateGlobalVersionArgs<T extends JsonObject = JsonObject> = {
  autosave: boolean
  /**
   * Branch to scope this operation to. `false` bypasses branching entirely.
   */
  branch?: false | string
  createdAt: string
  globalSlug: GlobalSlug
  publishedLocale?: string
  req?: Partial<PayloadRequest>
  /**
   * If true, returns the updated documents
   *
   * @default true
   */
  returning?: boolean
  select?: SelectType
  /**
   * If provided, the snapshot will be created
   * after a version is created (not during autosave)
   */
  snapshot?: true
  updatedAt: string
  versionData: T
}

export type CreateGlobalVersion = <T extends JsonObject = JsonObject>(
  args: CreateGlobalVersionArgs<T>,
) => Promise<Omit<TypeWithVersion<T>, 'parent'>>

export type DeleteVersions = (args: DeleteVersionsArgs) => Promise<void>

export type UpdateVersionArgs<T extends JsonObject = JsonObject> = {
  collection: CollectionSlug
  locale?: string
  /**
   * Additional database adapter specific options to pass to the query
   */
  options?: Record<string, unknown>
  req?: Partial<PayloadRequest>
  /**
   * If true, returns the updated documents
   *
   * @default true
   */
  returning?: boolean
  select?: SelectType
  versionData: {
    createdAt?: string
    latest?: boolean
    parent?: number | string
    publishedLocale?: string
    updatedAt?: string
    version: T
  }
} & (
  | {
      id: number | string
      where?: never
    }
  | {
      id?: never
      where: Where
    }
)

/**
 * @todo type as Promise<TypeWithVersion<T> | null> in 4.0
 */
export type UpdateVersion = <T extends JsonObject = JsonObject>(
  args: UpdateVersionArgs<T>,
) => Promise<TypeWithVersion<T>>

export type CreateArgs = {
  collection: CollectionSlug
  customID?: number | string
  data: Record<string, unknown>
  draft?: boolean
  locale?: string
  req?: Partial<PayloadRequest>
  /**
   * If true, returns the updated documents
   *
   * @default true
   */
  returning?: boolean
  select?: SelectType
}

export type DeleteBranchGlobalArgs = {
  branch: string
  globalSlug: string
  req?: Partial<PayloadRequest>
}

export type DeleteBranchGlobal = (args: DeleteBranchGlobalArgs) => Promise<void>

export type UpsertBranchGlobalChangeArgs = {
  branch: string
  globalSlug: string
  req?: Partial<PayloadRequest>
}

export type UpsertBranchGlobalChange = (args: UpsertBranchGlobalChangeArgs) => Promise<void>

export type FindDistinctArgs = {
  /**
   * Branch to scope this operation to. `false` bypasses branching entirely.
   */
  branch?: false | string
  collection: CollectionSlug
  field: string
  limit?: number
  locale?: string
  page?: number
  /**
   * Access constraints for relationship values traversed by the distinct field path.
   * Keys are relationship paths relative to the queried collection.
   */
  relatedAccess?: Record<string, Where>
  req?: Partial<PayloadRequest>
  sort?: Sort
  where?: Where
}

export type PaginatedDistinctDocs<T extends Record<string, unknown>> = {
  hasNextPage: boolean
  hasPrevPage: boolean
  limit: number
  nextPage?: null | number | undefined
  page: number
  pagingCounter: number
  prevPage?: null | number | undefined
  totalDocs: number
  totalPages: number
  values: T[]
}

export type FindDistinct = (
  args: FindDistinctArgs,
) => Promise<PaginatedDistinctDocs<Record<string, any>>>

export type Create = (args: CreateArgs) => Promise<Document>

export type UpdateOneArgs = {
  /**
   * Branch to scope this operation to. `false` bypasses branching entirely.
   */
  branch?: false | string
  collection: CollectionSlug
  data: Record<string, unknown>
  draft?: boolean
  /** A restored snapshot replaces localized values, including locales absent from the version. */
  isRestoringVersion?: boolean
  joins?: JoinQuery
  locale?: string
  /**
   * Additional database adapter specific options to pass to the query
   */
  options?: Record<string, unknown>
  req?: Partial<PayloadRequest>
  /**
   * If true, returns the updated documents
   *
   * @default true
   */
  returning?: boolean
  select?: SelectType
} & (
  | {
      id: number | string
      where?: never
    }
  | {
      id?: never
      where: Where
    }
)

/**
 * @todo type as Promise<Document | null> in 4.0
 */
export type UpdateOne = (args: UpdateOneArgs) => Promise<Document>

export type UpdateManyArgs = {
  collection: CollectionSlug
  data: Record<string, unknown>
  draft?: boolean
  joins?: JoinQuery
  limit?: number
  locale?: string
  /**
   * Additional database adapter specific options to pass to the query
   */
  options?: Record<string, unknown>
  req?: Partial<PayloadRequest>
  /**
   * If true, returns the updated documents
   *
   * @default true
   */
  returning?: boolean
  select?: SelectType
  sort?: Sort
  where: Where
}

export type UpdateMany = (args: UpdateManyArgs) => Promise<Document[] | null>

export type UpdateJobsArgs = {
  data: Record<string, unknown>
  req?: Partial<PayloadRequest>
  /**
   * If true, returns the updated documents
   *
   * @default true
   */
  returning?: boolean
} & (
  | {
      id: number | string
      limit?: never
      sort?: never
      where?: never
    }
  | {
      id?: never
      limit?: number
      sort?: Sort
      where: Where
    }
)

/**
 * Updates jobs matching the provided `where` condition.
 *
 * Job claims must only update jobs whose lease is missing or expired.
 * When a `processingToken` is provided, only jobs updated with that token may be returned.
 */
export type UpdateJobs = (args: UpdateJobsArgs) => Promise<Job[] | null>

export type UpsertArgs = {
  collection: CollectionSlug
  data: Record<string, unknown>
  joins?: JoinQuery
  locale?: string
  req?: Partial<PayloadRequest>
  /**
   * If true, returns the updated documents
   *
   * @default true
   */
  returning?: boolean
  select?: SelectType
  where: Where
}

export type Upsert = (args: UpsertArgs) => Promise<Document>

export type DeleteOneArgs = {
  /**
   * Branch to scope this operation to. `false` bypasses branching entirely.
   */
  branch?: false | string
  collection: CollectionSlug
  joins?: JoinQuery
  req?: Partial<PayloadRequest>
  /**
   * If true, returns the updated documents
   *
   * @default true
   */
  returning?: boolean
  select?: SelectType
  where: Where
}

/**
 * @todo type as Promise<Document | null> in 4.0
 */
export type DeleteOne = (args: DeleteOneArgs) => Promise<Document>

export type DeleteManyArgs = {
  collection: CollectionSlug
  joins?: JoinQuery
  req?: Partial<PayloadRequest>
  where: Where
}

export type DeleteMany = (args: DeleteManyArgs) => Promise<void>

export type Migration = {
  down: (args: unknown) => Promise<void>
  up: (args: unknown) => Promise<void>
} & MigrationData

export type MigrationData = {
  batch?: number
  id?: string
  name: string
}

export type PaginatedDocs<T = any> = {
  docs: T[]
  hasNextPage: boolean
  hasPrevPage: boolean
  limit: number
  nextPage?: null | number | undefined
  page?: number
  pagingCounter: number
  prevPage?: null | number | undefined
  totalDocs: number
  totalPages: number
}

export type DatabaseAdapterResult<T = BaseDatabaseAdapter> = {
  allowIDOnCreate?: boolean
  defaultIDType: 'number' | 'text'
  init: (args: { payload: Payload }) => T
  /**
   * The name of the database adapter. For example, "postgres" or "mongoose".
   *
   * @todo make required in 4.0
   */
  name?: string
}

export type DBIdentifierName =
  | ((Args: {
      /** The name of the parent table when using relational DBs */
      tableName?: string
    }) => string)
  | string

export type DynamicMigrationTemplate = (args: { filePath: string; payload: Payload }) => Promise<{
  downSQL?: string
  imports?: string
  upSQL?: string
}>

export type MigrationTemplateArgs = {
  downSQL?: string
  dynamic?: DynamicMigrationTemplate
  imports?: string
  packageName?: string
  upSQL?: string
}

export type GenerateSchemaArgs = {
  log?: boolean
  outputFile?: string
  /**
   * Format the generated schema with the project's oxfmt, falling back to Prettier.
   * @default true
   */
  prettify?: boolean
}

export type GenerateSchema = (args?: GenerateSchemaArgs) => Promise<{ outputFile: string }>
