import type { SQL } from 'drizzle-orm'
import type { FlattenedField, JoinQuery, PayloadRequest, SelectType } from 'payload'

import type { DrizzleAdapter, DrizzleTransaction, GenericColumn } from '../types.js'

type BaseArgs = {
  adapter: DrizzleAdapter
  /**
   * Collection slug for error reporting
   */
  collectionSlug?: string
  data: Record<string, unknown>
  db: DrizzleAdapter['drizzle'] | DrizzleTransaction
  fields: FlattenedField[]
  /**
   * Collection slug for error reporting
   */
  globalSlug?: string
  /**
   * When true, skips reading the data back from the database and returns the input data
   * @default false
   */
  ignoreResult?: 'idOnly' | boolean
  /** Only the snapshot write replaces all locales. Nested hook writes share the same request context. */
  isRestoringVersion?: boolean
  joinQuery?: JoinQuery
  path?: string
  req?: Partial<PayloadRequest>
  tableName: string
}

type CreateArgs = {
  customID?: number | string
  id?: never
  joinQuery?: never
  operation: 'create'
  select?: SelectType
  upsertConflictData?: never
  upsertTarget?: never
  where?: never
} & BaseArgs

type UpdateArgs = {
  customID?: never
  id?: number | string
  joinQuery?: JoinQuery
  operation: 'update'
  select?: SelectType
  /** Data applied only when an insert conflicts with an existing upsert target. */
  upsertConflictData?: Record<string, unknown>
  upsertTarget?: GenericColumn
  where?: SQL<unknown>
} & BaseArgs

export type Args = CreateArgs | UpdateArgs
