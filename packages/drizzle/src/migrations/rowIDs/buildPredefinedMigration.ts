import type { DrizzleSnapshotJSON } from 'drizzle-kit/api'
import type { DynamicMigrationTemplate } from 'payload'

import { randomUUID } from 'node:crypto'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import type { DrizzleAdapter } from '../../types.js'

import { buildRowIDMigration } from './buildMigration.js'

export const buildDynamicPredefinedRowIDMigration = ({
  packageName,
}: {
  packageName: string
}): DynamicMigrationTemplate => {
  return async ({ filePath, payload }) => {
    const adapter = payload.db as unknown as DrizzleAdapter
    const latestSnapshot = readdirSync(adapter.migrationDir)
      .filter((file) => file.endsWith('.json'))
      .sort()
      .reverse()[0]

    if (!latestSnapshot) {
      throw new Error(
        'The SQL row ID migration requires a previous migration snapshot matching the existing database. ' +
          'Create a baseline with the previous Payload version before generating this migration.',
      )
    }

    const { generateDrizzleJson, generateMigration, upSnapshot } = await adapter.requireDrizzleKit()
    const after = await generateDrizzleJson(adapter.schema)
    let before = JSON.parse(
      readFileSync(path.join(adapter.migrationDir, latestSnapshot), 'utf8'),
    ) as DrizzleSnapshotJSON

    if (upSnapshot && before.version < after.version) {
      before = upSnapshot(before)
    }

    const { plan, snapshot } = await buildRowIDMigration({
      adapter,
      before,
      after,
      generateMigration,
    })

    // Record only the row ID conversion so later migrations still see unrelated schema changes.
    snapshot.prevId = before.id
    snapshot.id = randomUUID()
    writeFileSync(`${filePath}.json`, JSON.stringify(snapshot, null, 2))

    return {
      imports: plan ? `import { migrateSQLRowIDs } from '${packageName}/migration-utils'` : '',
      upSQL: plan
        ? `await migrateSQLRowIDs({ db, plan: ${JSON.stringify(plan, null, 2)} })`
        : '// No legacy array or block row IDs need conversion.',
    }
  }
}
