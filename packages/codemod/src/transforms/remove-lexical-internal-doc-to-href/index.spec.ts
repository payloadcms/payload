import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Project } from 'ts-morph'
import { describe, expect, it } from 'vitest'

import { runTransform } from '../../utils/test-helpers.js'
import { removeLexicalInternalDocToHref } from './index.js'

const here = dirname(fileURLToPath(import.meta.url))
const fixture = (name: string) => readFile(join(here, name), 'utf8')

const apply = async (source: string) => {
  const project = new Project({ useInMemoryFileSystem: true })
  const file = project.createSourceFile('/fixture.ts', source)
  const result = await removeLexicalInternalDocToHref.apply({ packageJsons: [], project })

  return { ...result, output: file.getFullText() }
}

describe('remove-lexical-internal-doc-to-href', () => {
  it('replaces internalDocToHref with a TODO comment', async () => {
    const input = await fixture('basic.input.ts')
    const output = await fixture('basic.output.ts')

    expect(await runTransform({ source: input, transform: removeLexicalInternalDocToHref })).toBe(
      output,
    )
  })

  it('supports aliased imports, shorthand properties and the HTML converters', async () => {
    const input = await fixture('aliased.input.ts')
    const output = await fixture('aliased.output.ts')

    expect(await runTransform({ source: input, transform: removeLexicalInternalDocToHref })).toBe(
      output,
    )
  })

  it('notes each file it changed', async () => {
    const result = await apply(await fixture('aliased.input.ts'))

    expect(result.filesChanged).toEqual(['/fixture.ts'])
    expect(result.notes).toEqual([expect.stringContaining('removed `internalDocToHref`')])
  })

  it('notes options passed through a spread', async () => {
    const result =
      await apply(`import { LinkJSXConverter } from '@payloadcms/richtext-lexical/react'

const options = { internalDocToHref: () => '/' }

export const converters = { ...LinkJSXConverter({ ...options }) }
`)

    expect(result.filesChanged).toEqual([])
    expect(result.notes).toEqual([expect.stringContaining('use a spread')])
  })

  it('is idempotent', async () => {
    const output = await fixture('basic.output.ts')

    expect(await runTransform({ source: output, transform: removeLexicalInternalDocToHref })).toBe(
      output,
    )
  })

  it('leaves functions not imported from Lexical unchanged', async () => {
    const input = await fixture('no-match.input.ts')
    const output = await fixture('no-match.output.ts')
    const result = await apply(input)

    expect(result.output).toBe(output)
    expect(result.filesChanged).toEqual([])
    expect(result.notes).toBeUndefined()
  })
})
