import type { SQL } from 'drizzle-orm'
import type { Payload } from 'payload'

import { PgDialect } from 'drizzle-orm/pg-core'
import { describe, expect, it, vi } from 'vitest'

import type { BasePostgresAdapter, PostgresDB } from '../../types.js'

import { fetchAndResave } from './fetchAndResave/index.js'
import { migrateRelationships } from './migrateRelationships.js'

vi.mock('./fetchAndResave/index.js', () => ({ fetchAndResave: vi.fn() }))

const pgDialect = new PgDialect()

describe('migrateRelationships (Postgres v2-v3)', () => {
  it('should bind stored parent IDs instead of embedding them in the SQL', async () => {
    const injectedParentID = "x') OR 1=1; UPDATE users SET hash = 'owned'; --"
    const relationshipRow = { parent_id: injectedParentID, path: 'author', users_id: 1 }

    const info = vi.fn()
    const execute = vi
      .fn()
      .mockResolvedValueOnce({ rows: [{ parent_id: injectedParentID }] })
      .mockResolvedValueOnce({ rows: [relationshipRow] })
      .mockResolvedValue({ rows: [] })

    await migrateRelationships({
      adapter: {
        pgSchema: { schemaName: 'public' },
        relationshipsSuffix: '_rels',
      } as unknown as BasePostgresAdapter,
      collectionSlug: 'posts',
      db: { execute } as unknown as PostgresDB,
      debug: true,
      fields: [],
      isVersions: false,
      pathsToQuery: new Set(['author']),
      payload: { logger: { info } } as unknown as Payload,
      tableName: 'posts',
    })

    const queries = execute.mock.calls.map(([statement]) => pgDialect.sqlToQuery(statement as SQL))

    expect(queries).toHaveLength(3)

    for (const query of queries) {
      expect(query.sql).not.toContain(injectedParentID)
      expect(query.sql).not.toContain("'author'")
    }

    expect(queries[1]?.sql).toContain('parent_id IN ($2)')
    expect(queries[1]?.params).toStrictEqual(['author', injectedParentID])

    // Debug logs keep the values next to the placeholders
    expect(info).toHaveBeenCalledWith({
      msg: queries[1]?.sql,
      params: ['author', injectedParentID],
    })

    expect(vi.mocked(fetchAndResave)).toHaveBeenCalledWith(
      expect.objectContaining({ docsToResave: { [injectedParentID]: [relationshipRow] } }),
    )
  })
})
