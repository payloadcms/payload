import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/d1'
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { generateSQLiteDrizzleJson, generateSQLiteMigration } from 'drizzle-kit/api'
import { createRequire } from 'node:module'
import { describe, expect, it, vi } from 'vitest'

import { buildRowIDMigration } from './buildMigration.js'
import { migrateSQLRowIDs } from './migrate.js'

// Remove this standalone emulator suite once the CI integration-test matrix includes D1
// and runs test/database/row-id-migration.int.spec.ts against it.
describe.skipIf(!process.env.PAYLOAD_ROW_ID_D1)('D1 row ID migrations', () => {
  it.each(['number', 'uuid', 'uuidv7'] as const)(
    'should preserve children within the D1 call budget on a large schema with %s keys',
    async (idType) => {
      const require = createRequire(`${process.cwd()}/package.json`)
      const { Miniflare } = createRequire(require.resolve('wrangler/package.json'))('miniflare')
      const worker = new Miniflare({
        modules: true,
        script: 'export default {fetch() { return new Response("OK") }}',
        compatibilityDate: '2026-01-28',
        d1Databases: ['DB'],
      })

      try {
        const db = drizzle(await worker.getD1Database('DB'))
        const makeSchema = ({ isLegacy }: { isLegacy: boolean }) => {
          const makeRows = (name: string) =>
            sqliteTable(name, {
              id:
                isLegacy || idType !== 'number'
                  ? text('id').primaryKey()
                  : integer('id').primaryKey(),
              _order: integer('_order').default(1),
              _parent_id: integer('_parent_id').default(1),
              ...(!isLegacy ? { _uuid: text('_uuid') } : {}),
            })
          const rows = makeRows('rows')
          const children = sqliteTable('children', {
            id: integer('id').primaryKey(),
            _parent_id: (isLegacy || idType !== 'number'
              ? text('_parent_id')
              : integer('_parent_id')
            )
              .notNull()
              .references(() => rows.id, { onDelete: 'cascade' }),
            label: text('label'),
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

                return [name, sqliteTable(name, { id: integer('id').primaryKey() })]
              }),
            ),
          }
        }
        const before = await generateSQLiteDrizzleJson(makeSchema({ isLegacy: true }))
        const after = await generateSQLiteDrizzleJson(makeSchema({ isLegacy: false }))
        const empty = await generateSQLiteDrizzleJson({})

        for (const statement of await generateSQLiteMigration(empty, before))
          await db.run(sql.raw(statement))
        await db.run(sql.raw(`INSERT INTO rows (id) VALUES ('public-id')`))
        await db.run(sql.raw(`INSERT INTO children VALUES (7,'public-id','Child')`))
        const up = await buildRowIDMigration({
          adapter: { idType } as never,
          before,
          after,
          generateMigration: generateSQLiteMigration as never,
        })

        // Even if unrelated tables dominate the schema, the preflight must still find
        // external references before rebuilding and leave their rows intact.
        await db.run(
          sql`CREATE TABLE external_audit (row_id TEXT REFERENCES rows(id) ON DELETE CASCADE)`,
        )
        await db.run(sql`INSERT INTO external_audit VALUES ('public-id')`)
        await expect(migrateSQLRowIDs({ db, plan: up.plan })).rejects.toThrow(
          'table "external_audit" references "rows" but is outside the migration plan',
        )
        expect(await db.all(sql`SELECT row_id FROM external_audit`)).toEqual([
          { row_id: 'public-id' },
        ])
        await db.run(sql`DROP TABLE external_audit`)

        const all = vi.spyOn(db, 'all')
        const run = vi.spyOn(db, 'run')
        const batch = vi.spyOn(db.$client, 'batch')

        await migrateSQLRowIDs({ db, plan: up.plan })
        // D1 charges one call for a batch, rather than one call per statement.
        // Keep headroom under Free's 50-call budget for initialization and history.
        const databaseCalls =
          all.mock.calls.length + run.mock.calls.length + batch.mock.calls.length

        all.mockRestore()
        run.mockRestore()
        batch.mockRestore()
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
        expect(await db.all(sql.raw('SELECT count(*) AS count FROM rows'))).toEqual([{ count: 2 }])
        expect(
          await db.all(sql.raw(`SELECT name FROM sqlite_master WHERE name LIKE '__payload_%'`)),
        ).toEqual([])
      } finally {
        vi.restoreAllMocks()
        await worker.dispose()
      }
    },
    30000,
  )
})
