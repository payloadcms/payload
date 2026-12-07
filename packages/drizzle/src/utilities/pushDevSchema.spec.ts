import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { DrizzleAdapter } from '../types.js'

// The cache file `pushDevSchema` writes after a successful push. A fresh
// process reads it to decide whether the schema was already pushed.
const HASH_FILE_NAME = '.dev-schema-push.json'

const rawTables = {
  posts: {
    columns: {
      id: { name: 'id', type: 'numeric' },
      title: { name: 'title', type: 'varchar' },
    },
    name: 'posts',
  },
}

const makeAdapter = ({
  devRowExists,
  migrationDir,
}: {
  devRowExists: boolean
  migrationDir: string
}) => {
  const apply = vi.fn(async () => {})
  const pushSchema = vi.fn(async () => ({ apply, hasDataLoss: false, warnings: [] }))
  const loggerInfo = vi.fn()

  // Flip the rows `execute` returns so a test can simulate the database
  // being dropped and recreated between two starts.
  let hasDevRow = devRowExists

  const adapter = {
    drizzle: {
      insert: () => ({ values: async () => {} }),
    },
    execute: vi.fn(async () => ({
      rows: hasDevRow ? [{ batch: -1, name: 'dev' }] : [],
    })),
    logger: { info: loggerInfo },
    migrationDir,
    payload: {
      config: { localization: { localeCodes: ['en'] } },
      logger: { info: loggerInfo },
    },
    rawTables,
    requireDrizzleKit: async () => ({ pushSchema }),
    schema: {},
    schemaName: undefined,
    tables: { payload_migrations: {} },
  } as unknown as DrizzleAdapter

  return {
    adapter,
    apply,
    loggerInfo,
    pushSchema,
    setDevRowExists: (value: boolean) => {
      hasDevRow = value
    },
  }
}

// A new module instance simulates a fresh process: the module-level
// `previousSchema` cache starts empty, as it does on a cold start.
const freshPushDevSchema = async () => {
  vi.resetModules()
  const mod = await import('./pushDevSchema.js')
  return mod.pushDevSchema
}

describe('pushDevSchema', () => {
  let dir: string

  beforeEach(() => {
    vi.resetModules()
    delete process.env.PAYLOAD_FORCE_DRIZZLE_PUSH
    dir = mkdtempSync(path.join(tmpdir(), 'push-dev-schema-'))
  })

  afterEach(() => {
    rmSync(dir, { force: true, recursive: true })
    vi.restoreAllMocks()
  })

  it('pushes on a fresh process when no previous push was recorded', async () => {
    const { adapter, pushSchema } = makeAdapter({ devRowExists: true, migrationDir: dir })
    const pushDevSchema = await freshPushDevSchema()

    await pushDevSchema(adapter)

    expect(pushSchema).toHaveBeenCalledTimes(1)
  })

  it('skips the push on a fresh process when the schema is unchanged and a previous push was recorded', async () => {
    const { adapter, pushSchema } = makeAdapter({ devRowExists: true, migrationDir: dir })

    const firstStart = await freshPushDevSchema()
    await firstStart(adapter)
    expect(pushSchema).toHaveBeenCalledTimes(1)

    // A cold start in a new process, same schema, same database.
    const secondStart = await freshPushDevSchema()
    await secondStart(adapter)

    expect(pushSchema).toHaveBeenCalledTimes(1)
  })

  it('skips the push on a repeat call in the same process', async () => {
    const { adapter, pushSchema } = makeAdapter({ devRowExists: true, migrationDir: dir })
    const pushDevSchema = await freshPushDevSchema()

    await pushDevSchema(adapter)
    await pushDevSchema(adapter)

    expect(pushSchema).toHaveBeenCalledTimes(1)
  })

  it('pushes again when the schema changes', async () => {
    const { adapter, pushSchema } = makeAdapter({ devRowExists: true, migrationDir: dir })

    const firstStart = await freshPushDevSchema()
    await firstStart(adapter)
    expect(pushSchema).toHaveBeenCalledTimes(1)

    adapter.rawTables = {
      ...rawTables,
      comments: {
        columns: {
          id: { name: 'id', type: 'numeric' },
        },
        name: 'comments',
      },
    }

    const secondStart = await freshPushDevSchema()
    await secondStart(adapter)

    expect(pushSchema).toHaveBeenCalledTimes(2)
  })

  it('pushes when the recorded hash is unreadable', async () => {
    const { adapter, pushSchema } = makeAdapter({ devRowExists: true, migrationDir: dir })
    writeFileSync(path.join(dir, HASH_FILE_NAME), 'not-json{', 'utf-8')

    const pushDevSchema = await freshPushDevSchema()
    await pushDevSchema(adapter)

    expect(pushSchema).toHaveBeenCalledTimes(1)
  })

  it('pushes when the database has no dev-push row, even with a recorded hash', async () => {
    const { adapter, pushSchema, setDevRowExists } = makeAdapter({
      devRowExists: true,
      migrationDir: dir,
    })

    const firstStart = await freshPushDevSchema()
    await firstStart(adapter)
    expect(pushSchema).toHaveBeenCalledTimes(1)

    // The database was dropped and recreated after the push, so the
    // recorded hash must not skip a push the database still needs.
    setDevRowExists(false)

    const secondStart = await freshPushDevSchema()
    await secondStart(adapter)

    expect(pushSchema).toHaveBeenCalledTimes(2)
  })
})
