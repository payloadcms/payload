import { createClient } from '@libsql/client'
import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/libsql'
import { afterEach, describe, expect, it } from 'vitest'

import type { RowIDMigrationPlan } from './types.js'

import { migrateSQLRowIDs } from './migrate.js'

const plan: RowIDMigrationPlan = {
  createStatements: ['CREATE TABLE replacement (id INTEGER PRIMARY KEY, _uuid TEXT)'],
  dialect: 'sqlite',
  idType: 'number',
  indexStatements: [],
  tables: [
    {
      name: 'rowks',
      columns: ['id', '_uuid'],
      conversion: { newType: 'integer', oldType: 'text' },
      foreignKeys: [],
      key: 'rowks',
      knownIndexes: [],
      mapping: 'row_mapping',
      serialColumns: [],
      temporary: 'replacement',
    },
  ],
}

describe('SQLite row ID migration identifier comparisons', () => {
  const clients: ReturnType<typeof createClient>[] = []

  afterEach(() => {
    for (const client of clients) {
      client.close()
    }
    clients.length = 0
  })

  const createDatabase = async () => {
    const client = createClient({ url: ':memory:' })

    clients.push(client)
    const db = drizzle(client)

    await db.run(sql`PRAGMA foreign_keys = ON`)
    await db.run(sql`CREATE TABLE rowks (id TEXT PRIMARY KEY)`)
    await db.run(sql`INSERT INTO rowks VALUES ('public-id')`)
    return db
  }

  it('should reject an external table whose Kelvin sign folds to a planned ASCII name', async () => {
    const db = await createDatabase()

    await db.run(
      sql`CREATE TABLE "rowKs" (id INTEGER PRIMARY KEY, row_id TEXT REFERENCES ROWKS(id) ON DELETE CASCADE)`,
    )
    await db.run(sql`INSERT INTO "rowKs" VALUES (7, 'public-id')`)

    await expect(migrateSQLRowIDs({ db, plan })).rejects.toThrow(
      'table "rowKs" references "ROWKS" but is outside the migration plan',
    )
    expect(await db.all(sql`SELECT * FROM "rowKs"`)).toEqual([{ id: 7, row_id: 'public-id' }])
    expect(await db.all(sql`SELECT * FROM rowks`)).toEqual([{ id: 'public-id' }])
  })

  it('should keep a non-ASCII foreign-key target distinct from a planned ASCII name', async () => {
    const db = await createDatabase()

    await db.run(sql`CREATE TABLE "rowKs" (id TEXT PRIMARY KEY)`)
    await db.run(sql`CREATE TABLE audit (row_id TEXT REFERENCES "rowKs"(id))`)
    await db.run(sql`INSERT INTO "rowKs" VALUES ('external-id')`)
    await db.run(sql`INSERT INTO audit VALUES ('external-id')`)
    await migrateSQLRowIDs({ db, plan })

    expect(await db.all(sql`SELECT _uuid FROM rowks`)).toEqual([{ _uuid: 'public-id' }])
    expect(await db.all(sql`SELECT * FROM audit`)).toEqual([{ row_id: 'external-id' }])
  })

  it('should accept ASCII case variants of a planned table name', async () => {
    const db = await createDatabase()
    const childPlan: RowIDMigrationPlan = {
      ...plan,
      createStatements: [
        ...plan.createStatements,
        'CREATE TABLE child_replacement (id INTEGER PRIMARY KEY, row_id INTEGER REFERENCES replacement(id))',
      ],
      tables: [
        ...plan.tables,
        {
          ...plan.tables[0],
          name: 'children',
          columns: ['id', 'row_id'],
          conversion: undefined,
          foreignKeys: [{ column: 'row_id', target: 'rowks' }],
          key: 'children',
          temporary: 'child_replacement',
        },
      ],
    }

    await db.run(
      sql`CREATE TABLE ChIlDrEn (id INTEGER PRIMARY KEY, row_id TEXT REFERENCES ROWKS(id))`,
    )
    await db.run(sql`INSERT INTO ChIlDrEn VALUES (7, 'public-id')`)
    await migrateSQLRowIDs({ db, plan: childPlan })

    expect(
      await db.all(
        sql`SELECT child.id, parent._uuid FROM children AS child JOIN rowks AS parent ON child.row_id = parent.id`,
      ),
    ).toEqual([{ id: 7, _uuid: 'public-id' }])
  })
})
