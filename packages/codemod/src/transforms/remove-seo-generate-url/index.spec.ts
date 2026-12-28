import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Project } from 'ts-morph'
import { describe, expect, it } from 'vitest'

import { runTransform } from '../../utils/test-helpers.js'
import { removeSEOGenerateURL } from './index.js'

const here = dirname(fileURLToPath(import.meta.url))
const fixture = (name: string) => readFile(join(here, name), 'utf8')

const apply = async (source: string) => {
  const project = new Project({ useInMemoryFileSystem: true })
  const file = project.createSourceFile('/fixture.ts', source)
  const result = await removeSEOGenerateURL.apply({ packageJsons: [], project })

  return { ...result, output: file.getFullText() }
}

describe('remove-seo-generate-url', () => {
  it('replaces generateURL with a TODO comment', async () => {
    const input = await fixture('basic.input.ts')
    const output = await fixture('basic.output.ts')

    expect(await runTransform({ source: input, transform: removeSEOGenerateURL })).toBe(output)
  })

  it('supports aliased imports and shorthand properties', async () => {
    const input = await fixture('aliased.input.ts')
    const output = await fixture('aliased.output.ts')

    expect(await runTransform({ source: input, transform: removeSEOGenerateURL })).toBe(output)
  })

  it('notes each removal and GenerateURL type imports', async () => {
    const result = await apply(await fixture('aliased.input.ts'))

    expect(result.filesChanged).toEqual(['/fixture.ts'])
    expect(result.notes).toEqual([
      expect.stringContaining('`GenerateURL` type was removed'),
      expect.stringContaining('removed `generateURL` from seoPlugin'),
    ])
  })

  it('notes options passed through a spread', async () => {
    const result = await apply(`import { seoPlugin } from '@payloadcms/plugin-seo'

const options = { generateURL: () => '/' }

export const seo = seoPlugin({ ...options })
`)

    expect(result.filesChanged).toEqual([])
    expect(result.notes).toEqual([expect.stringContaining('use a spread')])
  })

  it('moves the TODO comment to its own line when the options fit on one line', async () => {
    const result = await apply(`import { seoPlugin } from '@payloadcms/plugin-seo'

export const plugins = [seoPlugin({ generateURL: () => '/' })]
`)

    expect(result.output).toBe(`import { seoPlugin } from '@payloadcms/plugin-seo'

export const plugins = [seoPlugin({
  // TODO: seoPlugin no longer accepts generateURL. Add generateFrontendURL to your collections and globals instead: https://payloadcms.com/docs/configuration/collections#frontend-url
})]
`)
  })

  it('is idempotent', async () => {
    const output = await fixture('basic.output.ts')

    expect(await runTransform({ source: output, transform: removeSEOGenerateURL })).toBe(output)
  })

  it('leaves unrelated generateURL options unchanged', async () => {
    const input = await fixture('no-match.input.ts')
    const output = await fixture('no-match.output.ts')
    const result = await apply(input)

    expect(result.output).toBe(output)
    expect(result.filesChanged).toEqual([])
    expect(result.notes).toBeUndefined()
  })
})
