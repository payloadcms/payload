import { dequal } from 'dequal'
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import prompts from 'prompts'

import type { BasePostgresAdapter } from '../postgres/types.js'
import type { DrizzleAdapter, PostgresDB, RawTable } from '../types.js'

const previousSchema: {
  localeCodes: null | string[]
  rawTables: null | Record<string, RawTable>
} = {
  localeCodes: null,
  rawTables: null,
}

// The file that records the last schema pushed to the database, so a cold
// start can skip pushing an unchanged schema. It lives in the migrations
// directory because that is the project-scoped directory the adapter
// already manages. Dev-only: `pushDevSchema` never runs in production.
const DEV_PUSH_HASH_FILE = '.dev-schema-push.json'

// `JSON.stringify` with sorted keys, so the hash is stable no matter what
// order the schema was built in.
const stableStringify = (value: unknown): string => {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value) ?? 'null'
  }

  if (Array.isArray(value)) {
    return `[${value.map((entry) => stableStringify(entry)).join(',')}]`
  }

  const entries = Object.entries(value as Record<string, unknown>)

  return `{${entries
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([key, entry]) => `${JSON.stringify(key)}:${stableStringify(entry)}`)
    .join(',')}}`
}

const getSchemaHash = (args: {
  extensions: { postgis: boolean }
  localeCodes: null | string[]
  rawTables: Record<string, RawTable>
  schemaName: null | string
  tablesFilter: null | string[]
}): string => {
  return createHash('sha256').update(stableStringify(args)).digest('hex')
}

const getHashFilePath = (adapter: DrizzleAdapter): string => {
  return path.join(adapter.migrationDir, DEV_PUSH_HASH_FILE)
}

const isHashRecord = (value: unknown): value is { hash: string } => {
  return (
    typeof value === 'object' && value !== null && 'hash' in value && typeof value.hash === 'string'
  )
}

const readPersistedHash = async (adapter: DrizzleAdapter): Promise<null | string> => {
  try {
    const parsed: unknown = JSON.parse(await readFile(getHashFilePath(adapter), 'utf-8'))

    if (isHashRecord(parsed)) {
      return parsed.hash
    }
  } catch {
    // Missing or unreadable file: no recorded push, so push.
  }

  return null
}

// A successful push records a row in `payload_migrations` (batch -1). If
// that row is gone the database was dropped or replaced since the hash was
// recorded, so the hash alone must not skip a push the database still needs.
const hasDevPushRow = async (adapter: DrizzleAdapter): Promise<boolean> => {
  try {
    const migrationsTable = adapter.schemaName
      ? `"${adapter.schemaName}"."payload_migrations"`
      : '"payload_migrations"'

    const drizzle = adapter.drizzle as PostgresDB

    const result = await adapter.execute({
      drizzle,
      raw: `SELECT * FROM ${migrationsTable} WHERE batch = '-1'`,
    })

    return result.rows.length > 0
  } catch {
    return false
  }
}

const persistHash = async (adapter: DrizzleAdapter, hash: string): Promise<void> => {
  try {
    const filePath = getHashFilePath(adapter)
    await mkdir(path.dirname(filePath), { recursive: true })
    await writeFile(filePath, JSON.stringify({ hash, version: 1 }), 'utf-8')
  } catch {
    // The hash is only a shortcut: a failed write must never break startup.
  }
}

/**
 * Pushes the development schema to the database using Drizzle.
 *
 * @param {DrizzleAdapter} adapter - The PostgresAdapter instance connected to the database.
 * @returns {Promise<void>} - A promise that resolves once the schema push is complete.
 */
export const pushDevSchema = async (adapter: DrizzleAdapter) => {
  const localeCodes =
    adapter.payload.config.localization && adapter.payload.config.localization.localeCodes

  const { extensions = {}, tablesFilter } = adapter as BasePostgresAdapter

  const schemaHash = getSchemaHash({
    extensions: { postgis: Boolean(extensions.postgis) },
    localeCodes: localeCodes ?? null,
    rawTables: adapter.rawTables,
    schemaName: adapter.schemaName ?? null,
    tablesFilter: tablesFilter ?? null,
  })

  if (process.env.PAYLOAD_FORCE_DRIZZLE_PUSH !== 'true') {
    const equal = dequal(previousSchema, {
      localeCodes,
      rawTables: adapter.rawTables,
    })

    if (equal) {
      if (adapter.logger) {
        adapter.payload.logger.info('No changes detected in schema, skipping schema push.')
      }

      return
    } else {
      previousSchema.localeCodes = localeCodes
      previousSchema.rawTables = adapter.rawTables
    }

    // A cold start: the in-memory cache is empty, so check the hash the
    // previous process recorded before paying for a full push.
    const persistedHash = await readPersistedHash(adapter)

    if (persistedHash === schemaHash && (await hasDevPushRow(adapter))) {
      if (adapter.logger) {
        adapter.payload.logger.info('No changes detected in schema, skipping schema push.')
      }

      return
    }
  }

  const { pushSchema } = await adapter.requireDrizzleKit()

  // This will prompt if clarifications are needed for Drizzle to push new schema
  const { apply, hasDataLoss, warnings } = await pushSchema(
    adapter.schema,
    adapter.drizzle,
    adapter.schemaName ? [adapter.schemaName] : undefined,
    tablesFilter,
    // Drizzle extensionsFilter supports only postgis for now
    // https://github.com/drizzle-team/drizzle-orm/blob/83daf2d5cf023112de878bc2249ee2c41a2a5b1b/drizzle-kit/src/cli/validations/cli.ts#L26
    extensions.postgis ? ['postgis'] : undefined,
  )

  if (warnings.length) {
    let message = `Warnings detected during schema push: \n\n${warnings.join('\n')}\n\n`

    if (hasDataLoss) {
      message += `DATA LOSS WARNING: Possible data loss detected if schema is pushed.\n\n`
    }

    message += `Accept warnings and push schema to database?`

    const { confirm: acceptWarnings } = await prompts(
      {
        name: 'confirm',
        type: 'confirm',
        initial: false,
        message,
      },
      {
        onCancel: () => {
          process.exit(0)
        },
      },
    )

    // Exit if user does not accept warnings.
    // Q: Is this the right type of exit for this interaction?
    if (!acceptWarnings) {
      process.exit(0)
    }
  }

  await apply()
  const migrationsTable = adapter.schemaName
    ? `"${adapter.schemaName}"."payload_migrations"`
    : '"payload_migrations"'

  const drizzle = adapter.drizzle as PostgresDB

  const result = await adapter.execute({
    drizzle,
    raw: `SELECT * FROM ${migrationsTable} WHERE batch = '-1'`,
  })

  const devPush = result.rows

  if (!devPush.length) {
    // Use drizzle for insert so $defaultFn's are called
    await drizzle.insert(adapter.tables.payload_migrations).values({
      name: 'dev',
      batch: -1,
    })
  } else {
    await adapter.execute({
      drizzle,
      raw: `UPDATE ${migrationsTable} SET updated_at = CURRENT_TIMESTAMP WHERE batch = '-1'`,
    })
  }

  await persistHash(adapter, schemaHash)
}
