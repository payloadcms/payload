import type { PostgresAdapter } from '@payloadcms/db-postgres'
import type { SQL, SQLWrapper } from '@payloadcms/db-postgres/drizzle'
import type { DrizzleAdapter, migrateSQLRowIDs, PostgresDB, SQLiteDB } from '@payloadcms/drizzle'
import type { SerializedBlockNode } from '@payloadcms/richtext-lexical'
import type { Migration, Payload } from 'payload'

/* eslint-disable payload/no-relative-monorepo-imports -- Exercise internal migration planning and drift checks without adding public exports. */
import { drizzle } from '@payloadcms/db-d1-sqlite/drizzle/d1'
import { sql } from '@payloadcms/db-postgres/drizzle'
import {
  integer,
  numeric,
  PgDialect,
  pgSchema,
  pgTable,
  serial,
  uniqueIndex,
  uuid,
  varchar,
} from '@payloadcms/db-postgres/drizzle/pg-core'
import * as sqlite from '@payloadcms/db-sqlite/drizzle/sqlite-core'
import { buildEditorState } from '@payloadcms/richtext-lexical'
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { dynamicImport } from 'payload'
import { expect, vi } from 'vitest'

import type {
  RowIDMigrationPlan,
  RowIDSnapshot,
} from '../../packages/drizzle/src/migrations/rowIDs/types.js'

import { assertRowIDsCanBePushed } from '../../packages/drizzle/src/migrations/rowIDs/assertCanPush.js'
import { buildRowIDMigration } from '../../packages/drizzle/src/migrations/rowIDs/buildMigration.js'
/* eslint-enable payload/no-relative-monorepo-imports */
import { test } from '../__helpers/int/vitest.js'
import { rowIDMigrationAuditTable } from './row-id-migration/shared.js'
import { rowIDStorageSlug, writeInputSlug } from './shared.js'

const fixtureDirectory = fileURLToPath(new URL('./row-id-migration/migrations/', import.meta.url))

test.suite(
  'SQL row ID migration',
  {
    config: './row-id-migration/config.ts',
    db: (adapter) =>
      adapter.startsWith('postgres') ||
      adapter.startsWith('sqlite') ||
      adapter.startsWith('vercel-postgres') ||
      adapter === 'supabase' ||
      adapter === 'd1',
  },
  () => {
    test.options.describe('D1 call budget', { db: (adapter) => adapter === 'd1' }, () => {
      let tableNames: string[] = []

      test.afterEach(async ({ payload }) => {
        vi.restoreAllMocks()
        const db = drizzle(payload.db.binding)
        await db.run(sql`DROP TABLE IF EXISTS external_audit`)
        for (const name of tableNames) {
          await db.run(sql`DROP TABLE IF EXISTS ${sql.identifier(name)}`)
        }
        tableNames = []
      })

      for (const idType of ['number', 'uuid', 'uuidv7'] as const) {
        test(`preserves children within the D1 call budget on a large schema with ${idType} keys`, async ({
          payload,
        }) => {
          const db = drizzle(payload.db.binding)
          const { generateDrizzleJson, generateMigration } = await payload.db.requireDrizzleKit()
          const { migrateSQLRowIDs } = await import('@payloadcms/db-d1-sqlite/migration-utils')
          const makeSchema = ({ isLegacy }: { isLegacy: boolean }) => {
            const makeRows = (name: string) =>
              sqlite.sqliteTable(name, {
                id:
                  isLegacy || idType !== 'number'
                    ? sqlite.text('id').primaryKey()
                    : sqlite.integer('id').primaryKey(),
                _order: sqlite.integer('_order').default(1),
                _parent_id: sqlite.integer('_parent_id').default(1),
                ...(!isLegacy ? { _uuid: sqlite.text('_uuid') } : {}),
              })
            const rows = makeRows('rows')
            const children = sqlite.sqliteTable('children', {
              id: sqlite.integer('id').primaryKey(),
              _parent_id: (isLegacy || idType !== 'number'
                ? sqlite.text('_parent_id')
                : sqlite.integer('_parent_id')
              )
                .notNull()
                .references(() => rows.id, { onDelete: 'cascade' }),
              label: sqlite.text('label'),
            })
            return {
              rows,
              children,
              ...Object.fromEntries(
                Array.from({ length: 20 }, (_, index) => {
                  const name = `extra_rows_${index}`

                  return [name, makeRows(name)]
                }),
              ),
              ...Object.fromEntries(
                Array.from({ length: 60 }, (_, index) => {
                  const name = `unrelated_${index}`

                  return [name, sqlite.sqliteTable(name, { id: sqlite.integer('id').primaryKey() })]
                }),
              ),
            }
          }
          const before = await generateDrizzleJson(makeSchema({ isLegacy: true }))
          const after = await generateDrizzleJson(makeSchema({ isLegacy: false }))
          const empty = await generateDrizzleJson({})

          tableNames = Object.keys(before.tables)
          for (const statement of await generateMigration(empty, before)) {
            await db.run(sql.raw(statement))
          }
          await db.run(sql.raw(`INSERT INTO rows (id) VALUES ('public-id')`))
          await db.run(sql.raw(`INSERT INTO children VALUES (7,'public-id','Child')`))
          const { plan } = await buildRowIDMigration({
            adapter: { idType },
            before,
            after,
            generateMigration,
          })

          if (!plan) {
            throw new Error('Expected a D1 row ID conversion plan')
          }

          // Even if unrelated tables dominate the schema, the preflight must still find
          // external references before rebuilding and leave their rows intact.
          await db.run(
            sql`CREATE TABLE external_audit (row_id TEXT REFERENCES rows(id) ON DELETE CASCADE)`,
          )
          await db.run(sql`INSERT INTO external_audit VALUES ('public-id')`)
          await expect(migrateSQLRowIDs({ db, plan })).rejects.toThrow(
            'table "external_audit" references "rows" but is outside the migration plan',
          )
          expect(await db.all(sql`SELECT row_id FROM external_audit`)).toEqual([
            { row_id: 'public-id' },
          ])
          await db.run(sql`DROP TABLE external_audit`)

          const all = vi.spyOn(db, 'all')
          const run = vi.spyOn(db, 'run')
          const batch = vi.spyOn(db.$client, 'batch')

          await migrateSQLRowIDs({ db, plan })
          // D1 charges one call for a batch, rather than one call per statement.
          // Keep headroom under Free's 50-call budget for initialization and history.
          const databaseCalls =
            all.mock.calls.length + run.mock.calls.length + batch.mock.calls.length

          expect(databaseCalls).toBeLessThanOrEqual(7)
          expect(
            await db.all(
              sql.raw(
                'SELECT child.label, parent._uuid FROM children child JOIN rows parent ON child._parent_id=parent.id',
              ),
            ),
          ).toEqual([{ label: 'Child', _uuid: 'public-id' }])
          expect(await db.all(sql.raw('PRAGMA foreign_key_check'))).toEqual([])
          await db.run(
            sql.raw(
              idType === 'number'
                ? `INSERT INTO rows (_uuid) VALUES ('public-id')`
                : `INSERT INTO rows (id,_uuid) VALUES ('new-physical-id','public-id')`,
            ),
          )
          expect(await db.all(sql.raw('SELECT count(*) AS count FROM rows'))).toEqual([
            { count: 2 },
          ])
          expect(
            await db.all(sql.raw(`SELECT name FROM sqlite_master WHERE name GLOB '__payload_*'`)),
          ).toEqual([])
        })
      }
    })

    test.options.describe(
      'SQLite row indexes',
      { db: (adapter) => adapter.startsWith('sqlite') || adapter === 'd1' },
      () => {
        const tableName = 'row_id_migration_items'

        test.afterEach(async ({ payload }) => {
          await payload.db.execute({
            drizzle: payload.db.drizzle,
            sql: sql`DROP TABLE IF EXISTS ${sql.identifier(tableName)}`,
          })
        })

        for (const localizedBefore of [false, true]) {
          test(`should migrate row IDs before ${localizedBefore ? 'removing' : 'adding'} array localization`, async ({
            payload,
          }) => {
            const adapter: Pick<DrizzleAdapter, 'drizzle' | 'requireDrizzleKit'> = payload.db
            const db = adapter.drizzle as SQLiteDB
            const { generateDrizzleJson, generateMigration } = await adapter.requireDrizzleKit()

            const indexName = localizedBefore
              ? 'row_id_migration_items_parent_uuid_1_idx'
              : 'row_id_migration_items_parent_uuid_idx'
            const columns = {
              _order: sqlite.integer('_order').notNull(),
              _parent_id: sqlite.integer('_parent_id').notNull(),
              ...(localizedBefore && { _path: sqlite.text('_path') }),
            }
            const locale = { _locale: sqlite.text('_locale').notNull() }
            const before = await generateDrizzleJson({
              rows: sqlite.sqliteTable(tableName, {
                ...columns,
                ...(localizedBefore && locale),
                id: sqlite.text('id').primaryKey(),
              }),
            })
            const converted = {
              ...columns,
              _uuid: sqlite.text('_uuid'),
              id: sqlite.integer('id').primaryKey(),
            }
            const after = await generateDrizzleJson({
              rows: localizedBefore
                ? sqlite.sqliteTable(tableName, converted, (row) => [
                    sqlite.uniqueIndex(indexName).on(row._parent_id, row._uuid),
                  ])
                : sqlite.sqliteTable(tableName, { ...converted, ...locale }, (row) => [
                    sqlite.uniqueIndex(indexName).on(row._parent_id, row._locale, row._uuid),
                  ]),
            })
            const table = sql.identifier(tableName)
            const readIndexColumns = async () =>
              (
                await db.all<{ name: string }>(
                  sql`SELECT name FROM pragma_index_info(${indexName}) ORDER BY seqno`,
                )
              ).map(({ name }) => name)

            for (const statement of await generateMigration(
              await generateDrizzleJson({}),
              before,
            )) {
              await db.run(sql.raw(statement))
            }
            await db.run(
              localizedBefore
                ? sql`INSERT INTO ${table} (_order, _parent_id, id, _locale) VALUES (1, 1, 'public-id', 'en')`
                : sql`INSERT INTO ${table} (_order, _parent_id, id) VALUES (1, 1, 'public-id')`,
            )
            const { plan, snapshot } = await buildRowIDMigration({
              adapter: { idType: 'number' },
              after,
              before,
              generateMigration,
            })

            if (!plan) {
              throw new Error('Expected a row ID conversion plan')
            }
            const { migrateSQLRowIDs } = await import('@payloadcms/db-sqlite/migration-utils')
            await migrateSQLRowIDs({ db, plan })

            const globalColumns = ['_parent_id', '_uuid']
            const localizedColumns = ['_parent_id', '_locale', '_uuid']
            expect(await readIndexColumns()).toEqual(
              localizedBefore ? localizedColumns : globalColumns,
            )
            expect(await db.all(sql`SELECT _uuid FROM ${table}`)).toEqual([{ _uuid: 'public-id' }])

            let previous = snapshot as typeof before
            if (!localizedBefore) {
              // The application chooses a locale for existing data before enforcing NOT NULL.
              const nullableLocale = await generateDrizzleJson({
                rows: sqlite.sqliteTable(
                  tableName,
                  { ...converted, _locale: sqlite.text('_locale') },
                  (row) => [sqlite.uniqueIndex(indexName).on(row._parent_id, row._uuid)],
                ),
              })
              for (const statement of await generateMigration(previous, nullableLocale)) {
                await db.run(sql.raw(statement))
              }
              await db.run(sql`UPDATE ${table} SET _locale = 'en' WHERE _locale IS NULL`)
              previous = nullableLocale
            }
            for (const statement of await generateMigration(previous, after)) {
              await db.run(sql.raw(statement))
            }
            expect(await readIndexColumns()).toEqual(
              localizedBefore ? globalColumns : localizedColumns,
            )
            expect(await db.all(sql`SELECT _uuid FROM ${table}`)).toEqual([{ _uuid: 'public-id' }])
          })
        }

        test('should preserve a v3 unique field index when the new row ID index uses its name', async ({
          payload,
        }) => {
          const adapter: Pick<DrizzleAdapter, 'drizzle' | 'requireDrizzleKit'> = payload.db
          const db = adapter.drizzle as SQLiteDB
          const { generateDrizzleJson, generateMigration } = await adapter.requireDrizzleKit()
          const columns = {
            _order: sqlite.integer('_order').notNull(),
            _parent_id: sqlite.integer('_parent_id').notNull(),
            parent_uuid: sqlite.text('parent_uuid'),
          }

          const indexName = 'row_id_migration_items_parent_uuid_idx'
          const before = await generateDrizzleJson({
            rows: sqlite.sqliteTable(
              tableName,
              { ...columns, id: sqlite.text('id').primaryKey() },
              (row) => [sqlite.uniqueIndex(indexName).on(row.parent_uuid)],
            ),
          })
          const after = await generateDrizzleJson({
            rows: sqlite.sqliteTable(
              tableName,
              { ...columns, id: sqlite.integer('id').primaryKey(), _uuid: sqlite.text('_uuid') },
              (row) => [sqlite.uniqueIndex(indexName).on(row._parent_id, row._uuid)],
            ),
          })
          const table = sql.identifier(tableName)
          for (const statement of await generateMigration(await generateDrizzleJson({}), before)) {
            await db.run(sql.raw(statement))
          }
          await db.run(
            sql`INSERT INTO ${table} (_order, _parent_id, id, parent_uuid) VALUES (1, 1, 'original', 'field-value')`,
          )
          const { plan, snapshot } = await buildRowIDMigration({
            adapter: { idType: 'number' },
            after,
            before,
            generateMigration,
          })
          if (!plan) {
            throw new Error('Expected a row ID conversion plan')
          }
          const { migrateSQLRowIDs } = await import('@payloadcms/db-sqlite/migration-utils')
          await migrateSQLRowIDs({ db, plan })
          const duplicateField = sql`INSERT INTO ${table} (_order, _parent_id, _uuid, parent_uuid) VALUES (2, 1, 'second', 'field-value')`
          const duplicateRowID = sql`INSERT INTO ${table} (_order, _parent_id, _uuid, parent_uuid) VALUES (2, 1, 'original', 'another-value')`
          await expect(db.run(duplicateField)).rejects.toMatchObject({
            cause: {
              message: expect.stringMatching(/UNIQUE constraint failed: [^\n]*\.parent_uuid\b/),
            },
          })
          await expect(db.run(duplicateRowID)).rejects.toMatchObject({
            cause: { message: expect.stringMatching(/UNIQUE constraint failed: [^\n]*\._uuid\b/) },
          })
          for (const statement of await generateMigration(snapshot as typeof before, after)) {
            await db.run(sql.raw(statement))
          }
          await db.run(duplicateField)
          await expect(db.run(duplicateRowID)).rejects.toMatchObject({
            cause: { message: expect.stringMatching(/UNIQUE constraint failed: [^\n]*\._uuid\b/) },
          })
        })
      },
    )

    test.options.describe(
      'cross-schema references',
      { db: (adapter) => adapter.startsWith('postgres') },
      () => {
        test.afterEach(async ({ payload }) => {
          const db = payload.db.drizzle as PostgresDB
          await db.execute(sql`DROP SCHEMA IF EXISTS row_id_migration_references CASCADE`)
          await db.execute(sql`DROP TABLE IF EXISTS public.row_id_cross_schema_items`)
        })

        test('checks owned sequences by column name before rebuilding rows', async ({ payload }) => {
          const { migrateSQLRowIDs } = await import('@payloadcms/db-postgres/migration-utils')
          const db = payload.db.drizzle as PostgresDB
          const schema = 'row_id_migration_references'
          await db.execute(sql`CREATE SCHEMA row_id_migration_references`)
          await db.execute(sql`CREATE TABLE row_id_migration_references.items (
            id text PRIMARY KEY, obsolete text, counter serial
          )`)
          await db.execute(sql`ALTER TABLE row_id_migration_references.items DROP COLUMN obsolete`)
          await db.execute(sql`GRANT SELECT ON row_id_migration_references.items TO PUBLIC`)
          await db.execute(
            sql`GRANT USAGE ON SEQUENCE row_id_migration_references.items_counter_seq TO PUBLIC`,
          )

          const migrate = (...createStatements: string[]) =>
            migrateSQLRowIDs({
              db,
              plan: {
                createStatements,
                dialect: 'postgresql',
                idType: 'number',
                indexStatements: [],
                tables: [
                  {
                    columns: ['id', '_uuid', 'counter'],
                    conversion: { newType: 'serial', oldType: 'text' },
                    foreignKeys: [],
                    key: 'items',
                    knownIndexes: [],
                    mapping: 'mapping',
                    name: 'items',
                    schema,
                    serialColumns: ['id', 'counter'],
                    temporary: 'replacement',
                  },
                ],
              },
            })
          const create = `CREATE TABLE ${schema}.replacement (id serial PRIMARY KEY, _uuid text, counter serial)`
          const read = `GRANT SELECT ON ${schema}.replacement TO PUBLIC`
          const usage = `GRANT USAGE ON SEQUENCE ${schema}.replacement_counter_seq TO PUBLIC`
          const update = `GRANT UPDATE ON SEQUENCE ${schema}.replacement_id_seq TO PUBLIC`
          const error = 'would change ownership, grants'

          await expect(migrate(create, usage)).rejects.toThrow(error)
          await expect(migrate(create, read)).rejects.toThrow(error)
          await expect(
            migrate(create.replace('counter serial', 'counter integer'), read),
          ).rejects.toThrow(error)
          await expect(migrate(create, read, usage, update)).rejects.toThrow(error)
          const insert = `GRANT INSERT ON ${schema}.replacement TO PUBLIC`
          const generate = `GRANT USAGE ON SEQUENCE ${schema}.replacement_id_seq TO PUBLIC`
          await expect(migrate(create, read, usage, generate)).rejects.toThrow(error)
          await db.execute(sql`GRANT INSERT ON row_id_migration_references.items TO PUBLIC`)
          await expect(migrate(create, read, usage, insert)).rejects.toThrow(error)
          await expect(migrate(create, read, usage, insert, update)).rejects.toThrow(error)
          await migrate(create, read, usage, insert, generate)
        })

        test('should preserve cross-schema references to public row tables when removing array localization', async ({
          payload,
        }) => {
          const adapter = payload.db as Pick<
            PostgresAdapter,
            'defaultDrizzleSnapshot' | 'drizzle' | 'requireDrizzleKit'
          >
          const { generateDrizzleJson, generateMigration } = await adapter.requireDrizzleKit()
          const referenceSchema = pgSchema('row_id_migration_references')
          const rows = pgTable('row_id_cross_schema_items', {
            _locale: varchar('_locale').notNull().default('en'),
            _order: integer('_order').notNull(),
            _parent_id: integer('_parent_id').notNull(),
            id: varchar('id').primaryKey(),
          })
          const references = referenceSchema.table('row_references', {
            id: integer('id').primaryKey(),
            row: varchar('row').references(() => rows.id),
          })
          const convertedRows = pgTable(
            'row_id_cross_schema_items',
            {
              _order: integer('_order').notNull(),
              _parent_id: integer('_parent_id').notNull(),
              _uuid: varchar('_uuid'),
              id: serial('id').primaryKey(),
            },
            (row) => [
              uniqueIndex('row_id_cross_schema_items_parent_uuid_idx').on(
                row._parent_id,
                row._uuid,
              ),
            ],
          )
          const convertedReferences = referenceSchema.table('row_references', {
            id: integer('id').primaryKey(),
            row: integer('row').references(() => convertedRows.id),
          })
          const before = await generateDrizzleJson({ referenceSchema, rows, references })
          const after = await generateDrizzleJson({
            referenceSchema,
            rows: convertedRows,
            references: convertedReferences,
          })

          for (const statement of await generateMigration(adapter.defaultDrizzleSnapshot, before)) {
            await adapter.drizzle.execute(sql.raw(statement))
          }
          await adapter.drizzle.execute(
            sql`INSERT INTO public.row_id_cross_schema_items (_order, _parent_id, id) VALUES (1, 1, 'public-row-id')`,
          )
          await adapter.drizzle.execute(
            sql`INSERT INTO row_id_migration_references.row_references (id, "row") VALUES (1, 'public-row-id')`,
          )
          const { plan, snapshot } = await buildRowIDMigration({
            adapter: { idType: 'serial' },
            before,
            after,
            generateMigration,
          })

          if (!plan) {
            throw new Error('Expected a cross-schema row ID conversion plan')
          }
          const { migrateSQLRowIDs } = await import('@payloadcms/db-postgres/migration-utils')

          await migrateSQLRowIDs({ db: adapter.drizzle, plan })
          const result = await adapter.drizzle.execute(sql`
          SELECT reference.id, rows._uuid
          FROM row_id_migration_references.row_references AS reference
          JOIN public.row_id_cross_schema_items AS rows ON reference."row" = rows.id
        `)

          expect(result.rows).toEqual([{ id: 1, _uuid: 'public-row-id' }])
          await expect(
            adapter.drizzle.execute(
              sql`INSERT INTO row_id_migration_references.row_references (id, "row") VALUES (2, -1)`,
            ),
          ).rejects.toMatchObject({ cause: { code: '23503' } })
          await adapter.drizzle.execute(
            sql`INSERT INTO public.row_id_cross_schema_items (_order, _parent_id, _uuid, _locale) VALUES (1, 1, 'public-row-id', 'es')`,
          )
          await expect(
            adapter.drizzle.execute(
              sql`INSERT INTO public.row_id_cross_schema_items (_order, _parent_id, _uuid, _locale) VALUES (2, 1, 'public-row-id', 'es')`,
            ),
          ).rejects.toMatchObject({ cause: { code: '23505' } })
          await adapter.drizzle.execute(
            sql`DELETE FROM public.row_id_cross_schema_items WHERE _locale = 'es'`,
          )
          for (const statement of await generateMigration(snapshot as typeof before, after)) {
            await adapter.drizzle.execute(sql.raw(statement))
          }
          await expect(
            adapter.drizzle.execute(
              sql`INSERT INTO public.row_id_cross_schema_items (_order, _parent_id, _uuid) VALUES (2, 1, 'public-row-id')`,
            ),
          ).rejects.toMatchObject({ cause: { code: '23505' } })
        })
      },
    )

    test('should migrate a committed v3 schema without changing public row IDs', async ({
      payload,
    }) => {
      await withV3Database({
        payload,
        run: async ({ adapter, query, table, upgrade, plan, migrate }) => {
          const documentID =
            adapter.idType === 'uuid' || adapter.idType === 'uuidv7'
              ? '019b3534-0000-7000-8000-000000000001'
              : 1
          const rows = table({ name: 'row_id_storage' })
          const items = table({ name: 'row_id_storage_items' })
          const blocks = table({ name: 'write_input_blocks_content' })
          const nestedItems = table({ name: 'write_input_blocks_content_items' })
          const localized = table({ name: 'write_input_blocks_content_items_locales' })

          await query({ statement: sql`INSERT INTO ${rows} (id) VALUES (${documentID})` })
          await query({
            statement: sql`INSERT INTO ${items} (_order, _parent_id, id, label) VALUES (1, ${documentID}, 'public-id', 'Original')`,
          })
          await query({
            statement: sql`INSERT INTO ${table({ name: 'write_input' })} (id) VALUES (${documentID})`,
          })
          await query({
            statement: sql`INSERT INTO ${blocks} (_order, _parent_id, _path, id) VALUES (1, ${documentID}, 'layout', 'block-id')`,
          })
          await query({
            statement: sql`INSERT INTO ${nestedItems} (_order, _parent_id, id, settings_label) VALUES (1, 'block-id', 'nested-id', 'Nested')`,
          })
          await query({
            statement: sql`INSERT INTO ${localized} (id, _locale, _parent_id, translations_label) VALUES (27, 'es', 'nested-id', 'Traducido')`,
          })
          await upgrade()
          const found = await payload.findByID({
            collection: rowIDStorageSlug,
            id: documentID,
            select: { items: true },
            overrideAccess: true,
          })

          expect(found.items).toEqual([{ id: 'public-id', label: 'Original' }])
          const storageID =
            typeof documentID === 'string' ? '019b3534-0000-7000-8000-000000000002' : 100
          await expect(
            query({
              statement: sql`INSERT INTO ${items} (id, _order, _parent_id, _uuid, label) VALUES (${storageID}, 2, ${documentID}, 'public-id', 'Another item')`,
            }),
          ).rejects.toMatchObject({
            cause: {
              message: expect.stringMatching(
                /duplicate key value violates unique constraint|UNIQUE constraint failed/,
              ),
            },
          })

          const nested = await payload.findByID({
            collection: writeInputSlug,
            id: documentID,
            select: { layout: true },
            locale: 'es',
            overrideAccess: true,
          })

          expect(nested.layout).toMatchObject([
            {
              id: 'block-id',
              blockType: 'content',
              items: [
                {
                  id: 'nested-id',
                  settings: { label: 'Nested' },
                  translations: { label: 'Traducido' },
                },
              ],
            },
          ])
          const keys = await query({ statement: sql`SELECT id, _uuid FROM ${nestedItems}` })

          if (adapter.idType === 'uuid' || adapter.idType === 'uuidv7') {
            // eslint-disable-next-line @vitest/no-conditional-expect -- The expected storage key format depends on the selected adapter's ID type.
            expect(keys[0].id).toMatch(
              adapter.idType === 'uuidv7' ? /^[\da-f-]{14}7[\da-f-]+$/ : /^[\da-f-]{36}$/,
            )
          } else {
            // eslint-disable-next-line @vitest/no-conditional-expect -- Numeric storage keys use a sequence instead of UUIDs.
            expect(Number(keys[0].id)).toBeGreaterThan(0)
          }
          await migrate({ db: adapter.drizzle, plan })
          expect(await query({ statement: sql`SELECT id, _uuid FROM ${nestedItems}` })).toEqual(
            keys,
          )
          const inserted = await query({
            statement: sql`INSERT INTO ${localized} (_parent_id, _locale, translations_label) SELECT id, 'en', 'New' FROM ${nestedItems} RETURNING id`,
          })

          expect(Number(inserted[0].id)).toBe(28)
          if (adapter.name === 'sqlite') {
            // eslint-disable-next-line @vitest/no-conditional-expect -- Foreign-key PRAGMAs are only available in SQLite.
            expect(await query({ statement: sql`PRAGMA foreign_key_check` })).toEqual([])
            // eslint-disable-next-line @vitest/no-conditional-expect -- Foreign-key PRAGMAs are only available in SQLite.
            expect(await query({ statement: sql`PRAGMA foreign_keys` })).toEqual([
              { foreign_keys: 1 },
            ])
          }
        },
      })
    })

    test('preserves the owner and order of every nested array item and translation across documents', async ({
      payload,
    }) => {
      await withV3Database({
        payload,
        run: async ({ adapter, query, table, upgrade }) => {
          const documents = table({ name: 'write_input' })
          const blocks = table({ name: 'write_input_blocks_content' })
          const items = table({ name: 'write_input_blocks_content_items' })
          const translations = table({ name: 'write_input_blocks_content_items_locales' })
          const documentIDs =
            adapter.defaultIDType === 'number'
              ? [1, 2]
              : ['019b3534-0000-7000-8000-000000000001', '019b3534-0000-7000-8000-000000000002']

          for (const documentID of documentIDs) {
            await query({ statement: sql`INSERT INTO ${documents} (id) VALUES (${documentID})` })
            for (const blockOrder of [3, 1, 5, 2, 4]) {
              const blockID = `${documentID}-block-${6 - blockOrder}`
              await query({
                statement: sql`INSERT INTO ${blocks} (id, _parent_id, _path, _order) VALUES (${blockID}, ${documentID}, 'layout', ${blockOrder})`,
              })
              const itemRows: SQL[] = []
              const translationRows: SQL[] = []
              for (const itemOrder of [5, 2, 4, 1, 3]) {
                const itemID = `${blockID}-item-${6 - itemOrder}`
                itemRows.push(sql`(${itemID}, ${blockID}, ${itemOrder}, ${`Label for ${itemID}`})`)
                for (const locale of ['en', 'es']) {
                  translationRows.push(sql`(${itemID}, ${locale}, ${`${locale}: ${itemID}`})`)
                }
              }
              await query({
                statement: sql`INSERT INTO ${items} (id, _parent_id, _order, settings_label) VALUES ${sql.join(itemRows, sql`, `)}`,
              })
              await query({
                statement: sql`INSERT INTO ${translations} (_parent_id, _locale, translations_label) VALUES ${sql.join(translationRows, sql`, `)}`,
              })
            }
          }

          const readOwners = ({ publicID }: { publicID: '_uuid' | 'id' }) =>
            query({
              statement: sql`SELECT b._parent_id AS document_id, b.${sql.identifier(publicID)} AS block_id,
              b._order AS block_order, i.${sql.identifier(publicID)} AS item_id, i._order AS item_order,
              i.settings_label, t._locale, t.translations_label
              FROM ${blocks} b JOIN ${items} i ON i._parent_id = b.id
              JOIN ${translations} t ON t._parent_id = i.id
              ORDER BY b._parent_id, b._order, i._order, t._locale`,
            })
          const before = await readOwners({ publicID: 'id' })
          expect(before).toHaveLength(100) // 2 documents × 5 blocks × 5 items × 2 locales
          await upgrade()
          expect(await readOwners({ publicID: '_uuid' })).toEqual(before)
        },
      })
    })

    test('preserves five sibling blocks with three levels of SQL blocks and three levels of embedded Lexical blocks', async ({
      payload,
    }) => {
      await withV3Database({
        payload,
        includeBlockRichText: true,
        run: async ({ adapter, query, table, upgrade }) => {
          const postID =
            adapter.defaultIDType === 'number' ? 1 : '019b3534-0000-7000-8000-000000000001'
          const post = table({ name: 'posts' })
          const outer = table({ name: 'posts_blocks_block_third' })
          const middle = table({ name: 'posts_blocks_block_fourth' })
          const leaf = table({ name: 'posts_blocks_block_first' })

          const expectedBlocks = [4, 1, 5, 2, 3].map((outerID) => ({
            id: `outer-${outerID}`,
            blockType: 'block-third',
            nested: [2, 1].map((middleID) => ({
              id: `middle-${outerID}-${middleID}`,
              blockType: 'block-fourth',
              nested: ['first', 'second'].map((position) => {
                const id = `leaf-${outerID}-${middleID}-${position}`
                return {
                  id,
                  blockType: 'block-first',
                  text: `Text for ${id}`,
                  richText:
                    position === 'first'
                      ? lexicalBlockDocument({
                          id: `section-${id}`,
                          blockType: 'section',
                          content: lexicalBlockDocument({
                            id: `column-${id}`,
                            blockType: 'column',
                            content: lexicalBlockDocument({
                              id: `caption-${id}`,
                              blockType: 'caption',
                              text: `Caption for ${id}`,
                            }),
                          }),
                        })
                      : null,
                }
              }),
            })),
          }))
          await query({
            statement: sql`INSERT INTO ${post} (id, title) VALUES (${postID}, 'Nested blocks')`,
          })
          // Stored order, insertion order, and public ID order differ.
          for (const [blockIndex, block] of [...expectedBlocks.entries()].reverse()) {
            await query({
              statement: sql`INSERT INTO ${outer} (_parent_id, _path, _order, id) VALUES (${postID}, 'blocks', ${blockIndex + 1}, ${block.id})`,
            })
            for (const [childIndex, child] of [...block.nested.entries()].reverse()) {
              const childPath = `blocks.${blockIndex}.nested`
              await query({
                statement: sql`INSERT INTO ${middle} (_parent_id, _path, _order, id) VALUES (${postID}, ${childPath}, ${childIndex + 1}, ${child.id})`,
              })
              const leafPath = `${childPath}.${childIndex}.nested`
              const leaves = child.nested
                .map(
                  ({ id, text, richText }, leafIndex) =>
                    sql`(${postID}, ${leafPath}, ${leafIndex + 1}, ${id}, ${text}, ${richText && JSON.stringify(richText)})`,
                )
                .reverse()
              await query({
                statement: sql`INSERT INTO ${leaf} (_parent_id, _path, _order, id, text, rich_text) VALUES ${sql.join(leaves, sql`, `)}`,
              })
            }
          }

          await upgrade()
          const found = await payload.findByID({
            collection: 'posts',
            id: postID,
            overrideAccess: true,
            select: {
              blocks: { 'block-third': { nested: { 'block-fourth': { nested: true } } } },
            },
          })
          expect(found.blocks).toMatchObject(expectedBlocks)
        },
      })
    })

    test('should preserve external references when refusing a row ID migration', async ({
      payload,
    }) => {
      await withV3Database({
        payload,
        referenceTable: 'drift',
        run: async ({ adapter, plan, query, table, upgrade }) => {
          const documentID =
            adapter.idType === 'uuid' || adapter.idType === 'uuidv7'
              ? '019b3534-0000-7000-8000-000000000001'
              : 1
          const rows = table({ name: 'row_id_storage_items' })
          const audit = table({ name: rowIDMigrationAuditTable })

          expect(plan.tables.some(({ name }) => name === rowIDMigrationAuditTable)).toBe(false)
          await query({
            statement: sql`INSERT INTO ${table({ name: 'row_id_storage' })} (id) VALUES (${documentID})`,
          })
          await query({
            statement: sql`INSERT INTO ${rows} (_order, _parent_id, id, label) VALUES (1, ${documentID}, 'public-id', 'Original')`,
          })
          await query({ statement: sql`INSERT INTO ${audit} (id, row_id) VALUES (7, 'public-id')` })

          const migration = upgrade()

          await expect(migration).rejects.toThrow(
            `SQL row ID migration detected schema drift: table "${adapter.name === 'postgres' ? `${adapter.schemaName || 'public'}.` : ''}${rowIDMigrationAuditTable}" references`,
          )
          await expect(migration).rejects.toThrow(
            'https://payloadcms.com/docs/database/migrations#custom-database-schema',
          )
          expect(await query({ statement: sql`SELECT id, row_id FROM ${audit}` })).toEqual([
            { id: 7, row_id: 'public-id' },
          ])
          expect(await query({ statement: sql`SELECT id, label FROM ${rows}` })).toEqual([
            { id: 'public-id', label: 'Original' },
          ])
        },
      })
    })

    test.options.describe(
      'chained foreign keys',
      { db: (adapter) => adapter.startsWith('sqlite') || adapter.startsWith('postgres') },
      () => {
        test.afterEach(async ({ payload }) => {
          for (const name of ['row_id_notes', 'row_id_annotations', 'row_id_reference_items']) {
            await payload.db.execute({
              drizzle: payload.db.drizzle,
              sql: sql`DROP TABLE IF EXISTS ${sql.identifier(name)}`,
            })
          }
        })

        for (const legacyNoteKey of ['integer', 'numeric'] as const) {
          test(`requires a custom migration for a foreign key that references a remapped column (v3 ${legacyNoteKey} foreign key)`, async ({
            payload,
          }) => {
            const adapter: Pick<
              DrizzleAdapter,
              'drizzle' | 'idType' | 'name' | 'requireDrizzleKit'
            > = payload.db
            const query = async ({ statement }: { statement: SQL }) =>
              adapter.name === 'postgres'
                ? (await (adapter.drizzle as PostgresDB).execute(statement)).rows
                : (adapter.drizzle as SQLiteDB).all(statement)
            const { generateDrizzleJson, generateMigration } = await adapter.requireDrizzleKit()
            const useUUID = adapter.idType === 'uuid' || adapter.idType === 'uuidv7'
            const makeSchema = ({ legacy }: { legacy: boolean }) => {
              if (adapter.name === 'postgres') {
                const storageID = useUUID ? uuid('id') : serial('id')
                const itemReference = useUUID ? uuid('item_id') : integer('item_id')
                const noteReference =
                  useUUID && !legacy ? uuid('annotation_id') : integer('annotation_id')
                const items = pgTable('row_id_reference_items', {
                  id: (legacy ? numeric('id') : storageID).primaryKey(),
                  _order: integer('_order').notNull(),
                  _parent_id: integer('_parent_id').notNull(),
                  label: varchar('label').notNull(),
                  ...(!legacy && { _uuid: numeric('_uuid') }),
                })
                const annotations = pgTable('row_id_annotations', {
                  item_id: (legacy ? numeric('item_id') : itemReference)
                    .primaryKey()
                    .references(() => items.id),
                })
                const notes = pgTable('row_id_notes', {
                  id: integer('id').primaryKey(),
                  annotation_id: (legacy && legacyNoteKey === 'numeric'
                    ? numeric('annotation_id')
                    : noteReference
                  )
                    .notNull()
                    .references(() => annotations.item_id),
                })
                return { items, annotations, notes }
              }
              const storageID = useUUID ? sqlite.text('id', { length: 36 }) : sqlite.integer('id')
              const itemReference = useUUID ? sqlite.text('item_id') : sqlite.integer('item_id')
              const noteReference =
                useUUID && !legacy ? sqlite.text('annotation_id') : sqlite.integer('annotation_id')
              const items = sqlite.sqliteTable('row_id_reference_items', {
                id: (legacy ? sqlite.numeric('id') : storageID).primaryKey(),
                _order: sqlite.integer('_order').notNull(),
                _parent_id: sqlite.integer('_parent_id').notNull(),
                label: sqlite.text('label').notNull(),
                ...(!legacy && { _uuid: sqlite.numeric('_uuid') }),
              })
              const annotations = sqlite.sqliteTable('row_id_annotations', {
                item_id: (legacy ? sqlite.numeric('item_id') : itemReference)
                  .primaryKey()
                  .references(() => items.id),
              })
              const notes = sqlite.sqliteTable('row_id_notes', {
                id: sqlite.integer('id').primaryKey(),
                annotation_id: (legacy && legacyNoteKey === 'numeric'
                  ? sqlite.numeric('annotation_id')
                  : noteReference
                )
                  .notNull()
                  .references(() => annotations.item_id),
              })
              return { items, annotations, notes }
            }
            const before = await generateDrizzleJson(makeSchema({ legacy: true }))
            const after = await generateDrizzleJson(makeSchema({ legacy: false }))
            const readNoteTarget = () =>
              query({
                statement: sql`
              SELECT CAST(item.id AS INTEGER) AS public_id, item.label
              FROM row_id_notes AS note
              JOIN row_id_annotations AS annotation ON note.annotation_id = annotation.item_id
              JOIN row_id_reference_items AS item ON annotation.item_id = item.id
              WHERE note.id = 100`,
              })
            for (const statement of await generateMigration(
              await generateDrizzleJson({}),
              before,
            )) {
              await query({ statement: sql.raw(statement) })
            }
            // With integer storage IDs, the stale reference to 2 can resolve to the second item.
            await query({
              statement: sql`INSERT INTO row_id_reference_items (id, _order, _parent_id, label)
            VALUES (2, 1, 10, 'First item'), (3, 2, 10, 'Second item')`,
            })
            await query({
              statement: sql`INSERT INTO row_id_annotations (item_id) VALUES (2), (3)`,
            })
            await query({
              statement: sql`INSERT INTO row_id_notes (id, annotation_id) VALUES (100, 2)`,
            })
            const originalTarget = await readNoteTarget()
            expect(originalTarget).toEqual([{ public_id: 2, label: 'First item' }])

            await expect(
              buildRowIDMigration({ adapter, before, after, generateMigration }),
            ).rejects.toThrow(/row_id_notes.*row_id_annotations\.item_id.*custom migration/i)
            expect(await readNoteTarget()).toEqual(originalTarget)
          })
        }
      },
    )

    test('should preserve hook-defined references included in the previous snapshot', async ({
      payload,
    }) => {
      await withV3Database({
        payload,
        referenceTable: 'snapshot',
        run: async ({ adapter, plan, query, table, upgrade }) => {
          const documentID =
            adapter.idType === 'uuid' || adapter.idType === 'uuidv7'
              ? '019b3534-0000-7000-8000-000000000001'
              : 1
          const rows = table({ name: 'row_id_storage_items' })
          const audit = table({ name: rowIDMigrationAuditTable })

          expect(plan.tables.some(({ name }) => name === rowIDMigrationAuditTable)).toBe(true)
          await query({
            statement: sql`INSERT INTO ${table({ name: 'row_id_storage' })} (id) VALUES (${documentID})`,
          })
          await query({
            statement: sql`INSERT INTO ${rows} (_order, _parent_id, id, label) VALUES (1, ${documentID}, 'public-id', 'Original')`,
          })
          await query({ statement: sql`INSERT INTO ${audit} (id, row_id) VALUES (7, 'public-id')` })
          await upgrade()
          expect(
            await query({
              statement: sql`SELECT audit.id, rows._uuid FROM ${audit} AS audit JOIN ${rows} AS rows ON audit.row_id = rows.id`,
            }),
          ).toEqual([{ id: 7, _uuid: 'public-id' }])
        },
      })
    })

    test.options(
      'should preserve external references with non-ASCII table names when refusing conversion',
      { db: (adapter) => adapter.startsWith('sqlite') || adapter === 'd1' },
      async ({ payload }) => {
        await withV3Database({
          payload,
          run: async ({ adapter, query, table, upgrade }) => {
            const documentID =
              adapter.idType === 'uuid' || adapter.idType === 'uuidv7'
                ? '019b3534-0000-7000-8000-000000000001'
                : 1
            // U+212A lowercases to ASCII k in JavaScript, but remains distinct in SQLite.
            const audit = table({ name: 'row_id_storage_blocKs_content' })
            const rows = table({ name: 'row_id_storage_items' })

            await query({
              statement: sql`CREATE TABLE ${audit} (id INTEGER PRIMARY KEY, row_id TEXT REFERENCES ROW_ID_STORAGE_ITEMS(id) ON DELETE CASCADE)`,
            })
            await query({
              statement: sql`INSERT INTO ${table({ name: 'row_id_storage' })} (id) VALUES (${documentID})`,
            })
            await query({
              statement: sql`INSERT INTO ${rows} (_order, _parent_id, id, label) VALUES (1, ${documentID}, 'public-id', 'Original')`,
            })
            await query({ statement: sql`INSERT INTO ${audit} VALUES (7, 'public-id')` })

            await expect(upgrade()).rejects.toThrow(
              'table "row_id_storage_blocKs_content" references "ROW_ID_STORAGE_ITEMS" but is outside the migration plan',
            )
            expect(await query({ statement: sql`SELECT id, row_id FROM ${audit}` })).toEqual([
              { id: 7, row_id: 'public-id' },
            ])
            expect(await query({ statement: sql`SELECT id, label FROM ${rows}` })).toEqual([
              { id: 'public-id', label: 'Original' },
            ])
          },
        })
      },
    )

    test.options(
      'should keep non-ASCII foreign-key targets distinct from planned tables',
      { db: (adapter) => adapter.startsWith('sqlite') || adapter === 'd1' },
      async ({ payload }) => {
        await withV3Database({
          payload,
          run: async ({ query, table, upgrade }) => {
            const external = table({ name: 'row_id_storage_blocKs_content' })
            const audit = table({ name: 'row_id_migration_external_audit' })

            await query({ statement: sql`CREATE TABLE ${external} (id TEXT PRIMARY KEY)` })
            await query({
              statement: sql`CREATE TABLE ${audit} (row_id TEXT REFERENCES ${external}(id))`,
            })
            await query({ statement: sql`INSERT INTO ${external} VALUES ('external-id')` })
            await query({ statement: sql`INSERT INTO ${audit} VALUES ('external-id')` })
            await upgrade()

            expect(await query({ statement: sql`SELECT id FROM ${external}` })).toEqual([
              { id: 'external-id' },
            ])
            expect(await query({ statement: sql`SELECT row_id FROM ${audit}` })).toEqual([
              { row_id: 'external-id' },
            ])
          },
        })
      },
    )

    test.options(
      'should preserve planned references with ASCII case variants in live table names',
      { db: (adapter) => adapter.startsWith('sqlite') || adapter === 'd1' },
      async ({ payload }) => {
        await withV3Database({
          payload,
          referenceTable: 'snapshot',
          run: async ({ adapter, query, table, upgrade }) => {
            const documentID =
              adapter.idType === 'uuid' || adapter.idType === 'uuidv7'
                ? '019b3534-0000-7000-8000-000000000001'
                : 1
            const rows = table({ name: 'row_id_storage_items' })
            const audit = table({ name: rowIDMigrationAuditTable })

            await query({
              statement: sql`INSERT INTO ${table({ name: 'row_id_storage' })} (id) VALUES (${documentID})`,
            })
            await query({
              statement: sql`INSERT INTO ${rows} (_order, _parent_id, id, label) VALUES (1, ${documentID}, 'public-id', 'Original')`,
            })
            await query({ statement: sql`INSERT INTO ${audit} VALUES (7, 'public-id')` })
            await query({ statement: sql`ALTER TABLE ${audit} RENAME TO row_id_audit_temporary` })
            await query({
              statement: sql`ALTER TABLE row_id_audit_temporary RENAME TO ROW_ID_MIGRATION_AUDIT`,
            })
            await upgrade()

            expect(
              await query({
                statement: sql`SELECT audit.id, rows._uuid FROM ${audit} AS audit JOIN ${rows} AS rows ON audit.row_id = rows.id`,
              }),
            ).toEqual([{ id: 7, _uuid: 'public-id' }])
          },
        })
      },
    )

    test('should migrate empty v3 array and block tables', async ({ payload }) => {
      await withV3Database({
        payload,
        run: async ({ query, table, upgrade }) => {
          await upgrade()
          expect(
            await query({
              statement: sql`SELECT _uuid FROM ${table({ name: 'row_id_storage_items' })}`,
            }),
          ).toEqual([])
          expect(
            await query({
              statement: sql`SELECT _uuid FROM ${table({ name: 'row_id_storage_blocks_content' })}`,
            }),
          ).toEqual([])
        },
      })
    })

    test('should preserve a zero numeric public row ID from v3', async ({ payload }) => {
      await withV3Database({
        payload,
        run: async ({ adapter, query, table, upgrade }) => {
          const id =
            adapter.idType === 'uuid' || adapter.idType === 'uuidv7'
              ? '019b3534-0000-7000-8000-000000000001'
              : 1

          await query({
            statement: sql`INSERT INTO ${table({ name: 'row_id_storage' })} (id) VALUES (${id})`,
          })
          await query({
            statement: sql`INSERT INTO ${table({ name: 'row_id_storage_numeric_items' })} (_order, _parent_id, id, label) VALUES (1, ${id}, 0, 'Zero')`,
          })
          await upgrade()
          const found = await payload.findByID({
            collection: rowIDStorageSlug,
            id,
            select: { numericItems: true },
            overrideAccess: true,
          })

          expect(found.numericItems).toEqual([{ id: 0, label: 'Zero' }])
        },
      })
    })

    test('should refuse to discard custom triggers on a v3 table', async ({ payload }) => {
      await withV3Database({
        payload,
        run: async ({ adapter, query, table, upgrade }) => {
          const name = 'row_id_migration_trigger'
          const rows = table({ name: 'row_id_storage_items' })

          if (adapter.name === 'postgres') {
            await query({
              statement: sql`CREATE FUNCTION ${table({ name })}() RETURNS trigger LANGUAGE plpgsql AS 'BEGIN RETURN NEW; END;'`,
            })
            await query({
              statement: sql`CREATE TRIGGER ${sql.identifier(name)} AFTER INSERT ON ${rows} FOR EACH ROW EXECUTE FUNCTION ${table({ name })}()`,
            })
          } else {
            await query({
              statement: sql`CREATE TRIGGER ${sql.identifier(name)} AFTER INSERT ON ${rows} BEGIN SELECT 1; END`,
            })
          }
          await expect(upgrade()).rejects.toThrow('custom triggers')
          const triggers =
            adapter.name === 'postgres'
              ? await query({
                  statement: sql`SELECT tgname AS name FROM pg_trigger WHERE tgname = ${name}`,
                })
              : await query({
                  statement: sql`SELECT name FROM sqlite_master WHERE type = 'trigger' AND name = ${name}`,
                })

          expect(triggers).toEqual([{ name }])
        },
      })
    })

    test('should preserve the v3 schema and data when conversion fails after table replacement', async ({
      payload,
    }) => {
      await withV3Database({
        payload,
        run: async ({ adapter, plan, migrate, query, table, upgrade }) => {
          const id =
            adapter.idType === 'uuid' || adapter.idType === 'uuidv7'
              ? '019b3534-0000-7000-8000-000000000001'
              : 1
          const rows = table({ name: 'row_id_storage_items' })

          await query({
            statement: sql`INSERT INTO ${table({ name: 'row_id_storage' })} (id) VALUES (${id})`,
          })
          await query({
            statement: sql`INSERT INTO ${rows} (_order, _parent_id, id, label) VALUES (1, ${id}, 'public-id', 'Original'), (2, ${id}, 'second-public-id', 'Original')`,
          })
          const failedIndex = new PgDialect().sqlToQuery(
            sql`CREATE UNIQUE INDEX row_id_migration_duplicate_label ON ${rows} (label)`,
          ).sql

          await expect(
            migrate({
              db: adapter.drizzle,
              plan: {
                ...plan,
                indexStatements: [...plan.indexStatements, failedIndex],
              },
            }),
          ).rejects.toMatchObject({
            cause: expect.objectContaining({
              message: expect.stringMatching(
                /could not create unique index|UNIQUE constraint failed/,
              ),
            }),
          })
          expect(
            await query({ statement: sql`SELECT id, label FROM ${rows} ORDER BY _order` }),
          ).toEqual([
            { id: 'public-id', label: 'Original' },
            { id: 'second-public-id', label: 'Original' },
          ])
          await upgrade()
          expect(
            await query({ statement: sql`SELECT _uuid, label FROM ${rows} ORDER BY _order` }),
          ).toEqual([
            { _uuid: 'public-id', label: 'Original' },
            { _uuid: 'second-public-id', label: 'Original' },
          ])
        },
      })
    })

    test.describe('migration without a previous snapshot', () => {
      let originalMigrationDir: string
      let migrationDir: string | undefined

      test.beforeEach(({ payload }) => {
        originalMigrationDir = payload.db.migrationDir
        migrationDir = mkdtempSync(path.join(fixtureDirectory, '../generated-'))
        payload.db.migrationDir = migrationDir
      })

      test.afterEach(({ payload }) => {
        payload.db.migrationDir = originalMigrationDir
        if (migrationDir) {
          rmSync(migrationDir, { force: true, recursive: true })
          migrationDir = undefined
        }
      })

      test('should refuse to create the predefined migration without a previous snapshot', async ({
        payload,
      }) => {
        await expect(
          payload.db.createMigration({
            payload,
            file: `${payload.db.packageName}/row-ids`,
            shouldPrompt: false,
          }),
        ).rejects.toThrow('requires a previous migration snapshot')
        expect(readdirSync(payload.db.migrationDir)).toEqual([])
      })
    })

    test('rolling back the generated migration preserves the converted rows', async ({
      payload,
    }) => {
      await withV3Database({
        payload,
        run: async ({ adapter, query, table, upgrade }) => {
          const parentID =
            adapter.defaultIDType === 'number' ? 1 : '019b3534-0000-7000-8000-000000000001'
          const rows = table({ name: 'row_id_storage_items' })
          await query({
            statement: sql`INSERT INTO ${table({ name: 'row_id_storage' })} (id) VALUES (${parentID})`,
          })
          await query({
            statement: sql`INSERT INTO ${rows} (_order, _parent_id, id, label) VALUES (1, ${parentID}, 'public-id', 'Original')`,
          })
          await upgrade()
          const readRows = () => query({ statement: sql`SELECT id, _uuid, label FROM ${rows}` })
          const converted = await readRows()
          expect(converted).toMatchObject([{ _uuid: 'public-id', label: 'Original' }])
          const result = await adapter.migrateDown()
          expect(result?.rolledBack).toEqual([expect.stringMatching(/_row_ids$/)])
          expect(await readRows()).toEqual(converted)
        },
      })
    })

    test('should require the row ID migration before pushing a v3 schema', async ({ payload }) => {
      await withV3Database({
        payload,
        run: async ({ adapter, upgrade }) => {
          await expect(assertRowIDsCanBePushed({ adapter })).rejects.toThrow(
            `--file ${adapter.packageName}/row-ids`,
          )
          await upgrade()
          await expect(assertRowIDsCanBePushed({ adapter })).resolves.toBeUndefined()
        },
      })
    })
  },
)

function lexicalBlockDocument(fields: { blockType: string; id: string } & Record<string, unknown>) {
  return buildEditorState<SerializedBlockNode>({
    nodes: [{ type: 'block', fields, format: '', version: 2 }],
  })
}

async function withV3Database({
  includeBlockRichText,
  referenceTable,
  payload,
  run,
}: {
  includeBlockRichText?: boolean
  payload: Payload
  referenceTable?: 'drift' | 'snapshot'
  run: (fixture: {
    adapter: DrizzleAdapter
    migrate: typeof migrateSQLRowIDs
    plan: RowIDMigrationPlan
    query: (args: { statement: SQL }) => Promise<Record<string, unknown>[]>
    table: (args: { name: string }) => SQLWrapper
    upgrade: () => Promise<void>
  }) => Promise<void>
}) {
  const adapter = payload.db as unknown as DrizzleAdapter
  const originalMigrationDir = adapter.migrationDir
  const keyMode =
    adapter.idType === 'uuid' || adapter.idType === 'uuidv7' ? `-${adapter.idType}` : ''
  const mode =
    adapter.name === 'postgres'
      ? adapter.schemaName
        ? 'postgres-custom-schema'
        : `postgres${keyMode}`
      : `sqlite${keyMode}`
  const baselineDirectory = path.join(fixtureDirectory, mode)
  const baselineName = readdirSync(baselineDirectory).find((name) => name.endsWith('.ts'))!
  const baseline = await dynamicImport<Migration>(path.join(baselineDirectory, baselineName))
  const query = async ({ statement }: { statement: SQL }): Promise<Record<string, unknown>[]> => {
    if (adapter.name === 'postgres') {
      return (await (adapter.drizzle as PostgresDB).execute(statement)).rows as Record<
        string,
        unknown
      >[]
    }
    return (adapter.drizzle as SQLiteDB).all(statement)
  }
  const table = ({ name }: { name: string }) =>
    adapter.name === 'postgres' && adapter.schemaName
      ? sql`${sql.identifier(adapter.schemaName)}.${sql.identifier(name)}`
      : sql.identifier(name)
  const { generateDrizzleJson, generateMigration } = await adapter.requireDrizzleKit()
  const snapshot = await generateDrizzleJson(adapter.schema)
  const empty = structuredClone(adapter.defaultDrizzleSnapshot)

  if (adapter.schemaName) {
    empty.schemas = { [adapter.schemaName]: adapter.schemaName }
  }
  const restoreStatements = await generateMigration(empty, snapshot)
  const migrationDir = mkdtempSync(path.join(fixtureDirectory, '../generated-'))

  try {
    await adapter.dropDatabase({ adapter })
    await adapter.migrate({
      migrations: [{ ...baseline, name: 'v3_baseline' }],
      shouldPrompt: false,
      forceAcceptWarning: true,
    })
    const before = JSON.parse(
      readFileSync(path.join(baselineDirectory, baselineName.replace('.ts', '.json')), 'utf8'),
    ) as RowIDSnapshot
    if (includeBlockRichText) {
      // Extend this fixture with the same rich-text column definition generated by v3.
      const leaf = Object.values(before.tables).find(
        ({ name }) => name === 'posts_blocks_block_first',
      )!
      const relation = Object.values(before.tables).find(({ name }) => name === 'relation_a')!
      const richTextColumn = relation.columns.rich_text!
      leaf.columns.rich_text = structuredClone(richTextColumn)
      await query({
        statement: sql`ALTER TABLE ${table({ name: leaf.name })} ADD COLUMN rich_text ${sql.raw(richTextColumn.type)}`,
      })
    }
    if (referenceTable) {
      const auditKey =
        adapter.name === 'postgres'
          ? `${adapter.schemaName || 'public'}.${rowIDMigrationAuditTable}`
          : rowIDMigrationAuditTable
      const withAudit = structuredClone(before)
      const audit = structuredClone(snapshot.tables[auditKey])
      const rows = Object.values(before.tables).find(({ name }) => name === 'row_id_storage_items')!

      audit.columns.row_id.type = rows.columns.id.type
      withAudit.tables[auditKey] = audit
      for (const statement of await generateMigration(before, withAudit)) {
        await query({ statement: sql.raw(statement) })
      }
      // Drift leaves the live reference out of the source snapshot on purpose.
      if (referenceTable === 'snapshot') {
        before.tables[auditKey] = audit
      }
    }
    const { plan, snapshot: convertedSnapshot } = await buildRowIDMigration({
      adapter,
      before,
      after: snapshot,
      generateMigration,
    })

    if (!plan) {
      throw new Error('Expected a v3 row ID conversion plan')
    }
    const { migrateSQLRowIDs } = await import(`${adapter.packageName}/migration-utils`)
    writeFileSync(
      path.join(migrationDir, baselineName.replace('.ts', '.json')),
      JSON.stringify(before),
    )
    adapter.migrationDir = migrationDir
    const created = await adapter.createMigration({
      payload,
      file: `${adapter.packageName}/row-ids`,
      migrationName: 'row_ids',
      shouldPrompt: false,
    })

    if (!created?.created || !created.path) {
      throw new Error('Expected a predefined row ID migration')
    }
    const migrationName = path.basename(created.path, '.ts')
    const generated = await dynamicImport<Migration>(created.path)
    const generatedSnapshot = JSON.parse(readFileSync(created.path.replace('.ts', '.json'), 'utf8'))

    expect(generatedSnapshot.tables).toEqual(convertedSnapshot.tables)
    expect(generatedSnapshot.prevId).toBe(before.id)
    expect(generatedSnapshot.id).not.toBe(before.id)
    const upgrade = async () => {
      await adapter.migrate({
        migrations: [{ ...generated, name: migrationName }],
        shouldPrompt: false,
        forceAcceptWarning: true,
      })
    }

    await run({ adapter, query, table, upgrade, plan, migrate: migrateSQLRowIDs })
  } finally {
    adapter.migrationDir = originalMigrationDir
    try {
      await adapter.dropDatabase({ adapter })
      if ('createExtensions' in adapter && typeof adapter.createExtensions === 'function') {
        await adapter.createExtensions()
      }
      for (const statement of restoreStatements) {
        await query({ statement: sql.raw(statement) })
      }
    } finally {
      rmSync(migrationDir, { force: true, recursive: true })
    }
  }
}
