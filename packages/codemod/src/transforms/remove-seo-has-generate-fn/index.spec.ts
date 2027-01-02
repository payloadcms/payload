import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Project } from 'ts-morph'
import { describe, expect, it } from 'vitest'

import { runTransform } from '../../utils/test-helpers.js'
import { removeSEOHasGenerateFn } from './index.js'

const here = dirname(fileURLToPath(import.meta.url))
const fixture = (name: string) => readFile(join(here, name), 'utf8')

const apply = async (source: string) => {
  const project = new Project({ useInMemoryFileSystem: true })
  const file = project.createSourceFile('/fixture.ts', source)
  const result = await removeSEOHasGenerateFn.apply({ packageJsons: [], project })

  return { ...result, output: file.getFullText() }
}

describe('remove-seo-has-generate-fn', () => {
  it('removes hasGenerateFn from PreviewField', async () => {
    const input = await fixture('basic.input.ts')
    const output = await fixture('basic.output.ts')

    expect(await runTransform({ source: input, transform: removeSEOHasGenerateFn })).toBe(output)
  })

  it('notes options passed through a spread', async () => {
    const result = await apply(`import { PreviewField } from '@payloadcms/plugin-seo/fields'

const options = { hasGenerateFn: true }

export const field = PreviewField({ ...options })
`)

    expect(result.filesChanged).toEqual([])
    expect(result.notes).toEqual([expect.stringContaining('use a spread')])
  })

  it('is idempotent', async () => {
    const output = await fixture('basic.output.ts')

    expect(await runTransform({ source: output, transform: removeSEOHasGenerateFn })).toBe(output)
  })

  it('leaves functions not imported from the SEO plugin unchanged', async () => {
    const source = `import { PreviewField } from './fields'

export const field = PreviewField({ hasGenerateFn: true })
`
    const result = await apply(source)

    expect(result.output).toBe(source)
    expect(result.filesChanged).toEqual([])
    expect(result.notes).toBeUndefined()
  })
})
