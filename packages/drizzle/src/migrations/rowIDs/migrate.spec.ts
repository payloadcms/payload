import { PgDialect } from 'drizzle-orm/pg-core'
import { describe, expect, it, vi } from 'vitest'

import type { RowIDMigrationPlan } from './types.js'

import { migrateSQLRowIDs } from './migrate.js'

const plan: RowIDMigrationPlan = {
  createStatements: ['CREATE TABLE replacement (id integer PRIMARY KEY, _uuid text)'],
  dialect: 'postgresql',
  idType: 'number',
  indexStatements: [],
  tables: [
    {
      columns: ['id', '_uuid'],
      conversion: { newType: 'integer', oldType: 'text' },
      foreignKeys: [],
      key: 'items',
      knownIndexes: [],
      mapping: 'mapping',
      name: 'items',
      serialColumns: [],
      temporary: 'replacement',
    },
  ],
}

describe('Postgres row ID migration', () => {
  it.each([false, true])(
    'checks replacement grants before copying rows (changed: %s)',
    async (changed) => {
      const execute = vi
        .fn()
        .mockResolvedValueOnce([{ name: 'id' }])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([{ grants_changed: changed }])
      const db = {
        transaction: (run: (tx: { execute: typeof execute }) => Promise<void>) => run({ execute }),
      }
      const migration = migrateSQLRowIDs({ db, plan })

      if (changed) {
        await expect(migration).rejects.toThrow('would change ownership, grants')
        expect(execute).toHaveBeenCalledTimes(4)
      } else {
        await migration
      }

      const dialect = new PgDialect()
      const queries = execute.mock.calls.map(([statement]) => dialect.sqlToQuery(statement).sql)
      expect(queries[2]).toBe(plan.createStatements[0])
      expect(queries[3]).toContain(
        'original_acl @> replacement_acl AND original_acl <@ replacement_acl',
      )
      expect(queries[3]).toContain('pg_policy')
      expect(queries[3]).toContain('attacl IS DISTINCT FROM')
      expect(queries[3]).toContain('relrowsecurity')
      expect(queries[3]).toContain('pg_get_expr(polwithcheck, polrelid)')
      expect(queries[3]).toContain('replacement_attribute.attname = original_attribute.attname')
      expect(queries[3]).toContain('pg_depend')
      expect(queries[3]).toContain(
        'replacement_sequence_dependency.refobjsubid = replacement_attribute.attnum',
      )
      expect(queries.includes('DROP TABLE "items"')).toBe(!changed)
    },
  )
})
