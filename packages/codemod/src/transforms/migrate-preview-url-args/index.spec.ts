import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Project } from 'ts-morph'
import { describe, expect, it } from 'vitest'

import { runTransform } from '../../utils/test-helpers.js'
import { migratePreviewURLArgs } from './index.js'

const here = dirname(fileURLToPath(import.meta.url))
const fixture = (name: string) => readFile(join(here, name), 'utf8')

const apply = async (source: string) => {
  const project = new Project({ useInMemoryFileSystem: true })
  const file = project.createSourceFile('/fixture.ts', source)
  const result = await migratePreviewURLArgs.apply({ packageJsons: [], project })

  return { ...result, output: file.getFullText() }
}

describe('migrate-preview-url-args', () => {
  it('replaces locale and payload with req.locale and req.payload', async () => {
    const input = await fixture('basic.input.ts')
    const output = await fixture('basic.output.ts')

    expect(await runTransform({ source: input, transform: migratePreviewURLArgs })).toBe(output)
  })

  it('is idempotent', async () => {
    const output = await fixture('basic.output.ts')

    expect(await runTransform({ source: output, transform: migratePreviewURLArgs })).toBe(output)
  })

  it('leaves functions that are not preview URL functions unchanged', async () => {
    const input = await fixture('no-match.input.ts')
    const result = await apply(input)

    expect(result.output).toBe(input)
    expect(result.filesChanged).toEqual([])
    expect(result.notes).toBeUndefined()
  })

  it('notes a live preview function that reads more than locale.code', async () => {
    const source = `export const Pages = {
  slug: 'pages',
  admin: {
    livePreview: {
      url: ({ data, locale }) => \`/\${locale.label}/\${data.slug}\`,
    },
  },
}
`
    const result = await apply(source)

    expect(result.output).toBe(source)
    expect(result.filesChanged).toEqual([])
    expect(result.notes).toEqual([expect.stringContaining('could not migrate')])
  })
})
