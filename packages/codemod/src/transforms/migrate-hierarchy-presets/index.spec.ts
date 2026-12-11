import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Project, SyntaxKind } from 'ts-morph'
import { describe, expect, it } from 'vitest'

import * as registry from '../../registry.js'
import { runTransforms } from '../../runner.js'
import { runTransform } from '../../utils/test-helpers.js'
import { migrateHierarchyPresets } from './index.js'

const here = dirname(fileURLToPath(import.meta.url))
const fixture = (name: string) => readFile(join(here, name), 'utf8')

describe('migrate-hierarchy-presets', () => {
  it.each(['basic', 'syntax', 'types', 'comments', 'no-match'])(
    'should migrate %s fixtures',
    async (name) => {
      const source = await fixture(`${name}.input.ts`)
      const output = await fixture(`${name}.output.ts`)

      expect(await runTransform({ source, transform: migrateHierarchyPresets })).toBe(output)
    },
  )

  it.each(['basic', 'syntax', 'types', 'comments', 'no-match'])(
    'should be idempotent for %s',
    async (name) => {
      const source = await fixture(`${name}.output.ts`)

      expect(await runTransform({ source, transform: migrateHierarchyPresets })).toBe(source)
    },
  )

  it('should preserve unsupported configs and report manual migration', async () => {
    const source = await fixture('unsupported.input.ts')
    const project = new Project({ useInMemoryFileSystem: true })
    const file = project.createSourceFile('/unsupported.ts', source)

    const result = await migrateHierarchyPresets.apply({ packageJsons: [], project })

    expect(file.getFullText()).toBe(source)
    expect(result.filesChanged).toEqual([])
    expect(result.notes).toHaveLength(11)
    expect(result.notes?.every((note) => note.includes('/unsupported.ts:'))).toBe(true)
  })

  it('should report only changed files and no changes on the second run', async () => {
    const project = new Project({ useInMemoryFileSystem: true })
    project.createSourceFile('/collections.ts', await fixture('basic.input.ts'))
    project.createSourceFile('/options.ts', await fixture('types.input.ts'))
    project.createSourceFile('/unrelated.ts', await fixture('no-match.input.ts'))

    const first = await migrateHierarchyPresets.apply({ packageJsons: [], project })
    const second = await migrateHierarchyPresets.apply({ packageJsons: [], project })

    expect(first.filesChanged.sort()).toEqual(['/collections.ts', '/options.ts'])
    expect(first.notes).toBeUndefined()
    expect(second).toEqual({ filesChanged: [] })
  })

  it('should register the migration for explicit invocation only', () => {
    expect(registry.optInTransforms).toContain(migrateHierarchyPresets)
    expect(registry.transforms).not.toContain(migrateHierarchyPresets)
  })

  it('should preserve v3 folder relationships when running the default transforms', async () => {
    const project = new Project({ useInMemoryFileSystem: true })
    const file = project.createSourceFile(
      '/pages.ts',
      `import type { CollectionConfig } from 'payload'
export const Pages: CollectionConfig = { slug: 'pages', fields: [], folders: true }`,
    )

    await runTransforms({ project, transforms: registry.transforms })

    const collection = file.getDescendantsOfKind(SyntaxKind.ObjectLiteralExpression)[0]!
    expect(collection.getProperty('folders')?.getText()).toBe('folders: true')
    expect(collection.getProperty('hierarchy')).toBeUndefined()
  })
})
