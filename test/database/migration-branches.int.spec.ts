import type { DrizzleAdapter, RequireDrizzleKit } from '@payloadcms/drizzle'

import { defaultDrizzleSnapshot } from '@payloadcms/drizzle/postgres'
import { pgTable, text } from 'drizzle-orm/pg-core'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { expect } from 'vitest'

import { test } from '../__helpers/int/vitest.js'

type MigrationAdapter = Pick<
  DrizzleAdapter,
  'createMigration' | 'migrationDir' | 'requireDrizzleKit' | 'schema'
>

type Snapshot = Parameters<Awaited<ReturnType<RequireDrizzleKit>>['generateMigration']>[0]

const directories: string[] = []

test.suite(
  'Postgres migration branches',
  {
    config: './config.ts',
    db: (adapter) => adapter === 'postgres',
  },
  () => {
    let originalSchema: MigrationAdapter['schema']
    let originalMigrationDir: string

    test.beforeEach(({ payload }) => {
      const adapter = payload.db as MigrationAdapter
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'payload-migration-branches-'))

      originalSchema = adapter.schema
      originalMigrationDir = adapter.migrationDir
      adapter.migrationDir = dir
      directories.push(dir)
    })

    test.afterEach(({ payload }) => {
      const adapter = payload.db as MigrationAdapter

      adapter.schema = originalSchema
      adapter.migrationDir = originalMigrationDir

      for (const dir of directories.splice(0)) {
        fs.rmSync(dir, { force: true, recursive: true })
      }
    })

    test('should create only new SQL after combining migrations from two branches', async ({
      payload,
    }) => {
      const adapter = payload.db as MigrationAdapter
      const { branchA, branchB, kit } = await writeBranchedHistory({ adapter })

      adapter.schema = {
        ...adapter.schema,
        next: pgTable('migration_branch_next', { title: text() }),
      }

      const result = await adapter.createMigration({
        migrationName: 'merge',
        payload,
        shouldPrompt: false,
      })

      expect(result?.created).toBe(true)

      const migration = fs.readFileSync(result!.path!, 'utf8')
      const snapshot = JSON.parse(fs.readFileSync(result!.path!.replace(/\.ts$/, '.json'), 'utf8'))

      expect(migration).toContain('CREATE TABLE "migration_branch_next"')
      expect(migration).not.toContain('CREATE TABLE "migration_branch_a"')
      expect(migration).not.toContain('CREATE TABLE "migration_branch_b"')
      expect(snapshot.prevIds).toEqual(expect.arrayContaining([branchA.id, branchB.id]))
      expect(snapshot.prevIds).toHaveLength(2)

      const merged = await kit.reconstruct!(readSnapshots({ dir: adapter.migrationDir }))
      const unchanged = await kit.generateMigration(
        merged,
        await kit.generateDrizzleJson(adapter.schema),
      )

      expect(merged.leafIds).toEqual([snapshot.id])
      expect(unchanged.sqlStatements).toEqual([])
    })

    test('should stop before writing a migration when branches conflict', async ({ payload }) => {
      const adapter = payload.db as MigrationAdapter

      await writeBranchedHistory({ adapter, hasConflict: true })

      const filesBefore = fs.readdirSync(adapter.migrationDir)

      const result = adapter.createMigration({
        migrationName: 'conflict',
        payload,
        shouldPrompt: false,
      })

      await expect(result).rejects.toThrow(/Conflicting migrations/)
      await expect(result).rejects.toThrow('20200102_a.json')
      await expect(result).rejects.toThrow('20200103_b.json')
      expect(fs.readdirSync(adapter.migrationDir)).toEqual(filesBefore)
    })

    test('should skip an automatic migration when merged branches need no new SQL', async ({
      payload,
    }) => {
      const adapter = payload.db as MigrationAdapter

      await writeBranchedHistory({ adapter })

      const filesBefore = fs.readdirSync(adapter.migrationDir)
      const result = await adapter.createMigration({
        forceAcceptWarning: true,
        payload,
        shouldPrompt: false,
        skipEmpty: true,
      })

      expect(result).toEqual({ created: false })
      expect(fs.readdirSync(adapter.migrationDir)).toEqual(filesBefore)
    })

    test('should save a merging snapshot for an explicitly requested blank migration', async ({
      payload,
    }) => {
      const adapter = payload.db as MigrationAdapter
      const { branchA, branchB, kit } = await writeBranchedHistory({ adapter })
      const result = await adapter.createMigration({
        forceAcceptWarning: true,
        migrationName: 'blank',
        payload,
        shouldPrompt: false,
      })

      expect(result?.created).toBe(true)

      const snapshot = JSON.parse(fs.readFileSync(result!.path!.replace(/\.ts$/, '.json'), 'utf8'))
      const merged = await kit.reconstruct!(readSnapshots({ dir: adapter.migrationDir }))

      expect(snapshot.prevIds).toEqual(expect.arrayContaining([branchA.id, branchB.id]))
      expect(snapshot.deltas).toEqual([])
      expect(merged.leafIds).toEqual([snapshot.id])
      expect(fs.readFileSync(result!.path!, 'utf8')).toContain('// Migration code')
    })
  },
)

async function writeBranchedHistory({
  adapter,
  hasConflict = false,
}: {
  adapter: MigrationAdapter
  hasConflict?: boolean
}) {
  const kit = await adapter.requireDrizzleKit()
  const { snapshot: base } = await kit.generateMigration(
    defaultDrizzleSnapshot,
    await kit.generateDrizzleJson(adapter.schema),
  )
  const baseState = await kit.reconstruct!({ '20200101_base.json': base! })
  const schemaA = { ...adapter.schema, branchA: pgTable('migration_branch_a', { title: text() }) }
  const schemaB = {
    ...adapter.schema,
    branchB: pgTable(hasConflict ? 'migration_branch_a' : 'migration_branch_b', { other: text() }),
  }
  const { snapshot: branchA } = await kit.generateMigration(
    baseState,
    await kit.generateDrizzleJson(schemaA),
  )
  const { snapshot: branchB } = await kit.generateMigration(
    baseState,
    await kit.generateDrizzleJson(schemaB),
  )

  for (const [fileName, snapshot] of Object.entries({
    '20200101_base.json': base,
    '20200102_a.json': branchA,
    '20200103_b.json': branchB,
  })) {
    fs.writeFileSync(path.join(adapter.migrationDir, fileName), JSON.stringify(snapshot))
  }

  adapter.schema = hasConflict ? schemaA : { ...schemaA, ...schemaB }

  return { branchA: branchA!, branchB: branchB!, kit }
}

function readSnapshots({ dir }: { dir: string }): Record<string, Snapshot> {
  return Object.fromEntries(
    fs
      .readdirSync(dir)
      .filter((file) => file.endsWith('.json'))
      .map((file) => [file, JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'))]),
  )
}
