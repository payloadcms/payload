import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Project } from 'ts-morph'
import { describe, expect, it } from 'vitest'

import { runTransform } from '../../utils/test-helpers.js'
import { migrateSharpToTransformer } from './index.js'

const here = dirname(fileURLToPath(import.meta.url))
const fixture = (name: string) => readFile(join(here, name), 'utf8')

const runTransformWithNotes = async ({ input }: { input: string }) => {
  const project = new Project({ useInMemoryFileSystem: true })
  const file = project.createSourceFile('/payload.config.ts', input)
  const result = await migrateSharpToTransformer.apply({ packageJsons: [], project })

  return { notes: result.notes ?? [], source: file.getFullText() }
}

const runTransformOnFiles = async ({ files }: { files: Record<string, string> }) => {
  const project = new Project({ useInMemoryFileSystem: true })

  for (const [path, source] of Object.entries(files)) {
    project.createSourceFile(path, source)
  }

  const result = await migrateSharpToTransformer.apply({ packageJsons: [], project })
  const sources = Object.fromEntries(
    Object.keys(files).map((path) => [path, project.getSourceFileOrThrow(path).getFullText()]),
  )

  return { filesChanged: result.filesChanged, notes: result.notes ?? [], sources }
}

const splitConfig = ({
  importPath = './collections/Media',
  importStatement,
}: {
  importPath?: string
  importStatement?: string
} = {}) => `import { buildConfig } from 'payload'
import sharp from 'sharp'

${importStatement ?? `import { Media } from '${importPath}'`}

export default buildConfig({
  collections: [Media],
  sharp,
})
`

describe('migrate-sharp-to-transformer', () => {
  it('keeps native image dimensions and moves processing options to the collection transformer', async () => {
    const input = `import sharp from 'sharp'
import { buildConfig } from 'payload'

export default buildConfig({
  collections: [{
    slug: 'media',
    fields: [],
    upload: {
      crop: false,
      imageSizes: [{ name: 'thumb', width: 400, formatOptions: { format: 'webp' } }],
    },
  }],
  sharp,
})
`
    const result = await runTransform({ source: input, transform: migrateSharpToTransformer })

    expect(result).toMatch(/imageSizes: \[\{ name: 'thumb', width: 400 \}\]/)
    expect(result).toMatch(/variants: \{ thumb: \{ formatOptions: \{ format: 'webp' \} \} \}/)
    expect(result).toContain('crop: false')
  })

  it('moves a top-level sharp dependency and per-collection Sharp options into sharpTransformer', async () => {
    const input = await fixture('basic.input.ts')
    const output = await fixture('basic.output.ts')

    const result = await runTransform({ source: input, transform: migrateSharpToTransformer })

    expect(result).toBe(output)
  })

  it('is idempotent', async () => {
    const output = await fixture('basic.output.ts')

    const result = await runTransform({ source: output, transform: migrateSharpToTransformer })

    expect(result).toBe(output)
  })

  it('no-ops on unrelated code', async () => {
    const input = await fixture('no-match.input.ts')
    const output = await fixture('no-match.output.ts')

    const result = await runTransform({ source: input, transform: migrateSharpToTransformer })

    expect(result).toBe(output)
  })

  it('moves a custom global transformer without adding Sharp based on native sizes', async () => {
    const input = await fixture('existing-transformers.input.ts')
    const output = await fixture('existing-transformers.output.ts')

    const result = await runTransform({ source: input, transform: migrateSharpToTransformer })

    expect(result).toBe(output)
  })

  it.each([
    ['Sharp options', `sharpTransformer({ collections: { media: { resizeOptions } } })`],
    ['a custom transformer', 'otherTransformer(resizeOptions)'],
  ])(
    'leaves the whole config intact when moving %s would read a later binding',
    async (_, stage) => {
      const input = `import { buildConfig } from 'payload'
import { sharpTransformer } from '@payloadcms/transformer-sharp'
import { otherTransformer } from './otherTransformer.js'
const Media = { slug: 'media', fields: [], upload: true }
const resizeOptions = { width: 400 }
export default buildConfig({
  collections: [{ slug: 'images', fields: [], upload: false }, Media],
  upload: { transformers: [${stage}] },
})
`
      const result = await runTransformWithNotes({ input })

      expect(result.source).toBe(input)
      expect(result.notes).toContainEqual(expect.stringContaining('collection "media"'))
    },
  )

  it('keeps an earlier collection intact when a Sharp option comes from the config function scope', async () => {
    const input = `import { buildConfig } from 'payload'
import { sharpTransformer } from '@payloadcms/transformer-sharp'
const Media = { slug: 'media', fields: [], upload: true }
export function makeConfig(resizeOptions: { width: number }) {
  return buildConfig({
    collections: [{ slug: 'images', fields: [], upload: true }, Media],
    upload: { transformers: [sharpTransformer({ resizeOptions })] },
  })
}
`
    const result = await runTransformWithNotes({ input })

    expect(result.source).toBe(input)
    expect(result.notes).toContainEqual(expect.stringContaining('collection "media"'))
  })

  it('moves static beta Sharp options into an earlier collection initializer', async () => {
    const input = `import { buildConfig } from 'payload'
import { sharpTransformer } from '@payloadcms/transformer-sharp'
const Media = { slug: 'media', fields: [], upload: true }
export default buildConfig({
  collections: [Media],
  upload: { transformers: [sharpTransformer({ collections: { media: { resizeOptions: { width: 400 } } } })] },
})
`
    const result = await runTransformWithNotes({ input })

    expect(result.source).toContain(
      'transformers: [sharpTransformer({ resizeOptions: { width: 400 } })]',
    )
    expect(result.source).not.toContain('collections: { media:')
    expect(await runTransformWithNotes({ input: result.source })).toEqual({
      notes: [],
      source: result.source,
    })
  })

  it('preserves an indirect beta Sharp stage for manual migration', async () => {
    const input = `import { buildConfig } from 'payload'
import { sharpTransformer } from '@payloadcms/transformer-sharp'
const Media = { slug: 'media', fields: [], upload: true }
const stage = sharpTransformer({ collections: { media: { variants: [{ name: 'thumb', width: 400 }] } } })
export default buildConfig({
  collections: [Media],
  upload: { transformers: [stage] },
})
`
    const result = await runTransformWithNotes({ input })

    expect(result.source).toBe(input)
    expect(result.notes).toContainEqual(expect.stringContaining('stage'))
  })

  it.each(['upload', 'upload: sharedUpload'])(
    'reports indirect global upload options (%s)',
    async (uploadEntry) => {
      const input = `import { buildConfig } from 'payload'
import { sharpTransformer } from '@payloadcms/transformer-sharp'
const sharedUpload = { transformers: [sharpTransformer()] }
const upload = sharedUpload
export default buildConfig({
  collections: [{ slug: 'media', fields: [], upload: true }],
  ${uploadEntry},
})
`
      const result = await runTransformWithNotes({ input })

      expect(result.source).toBe(input)
      expect(result.notes).toContainEqual(expect.stringContaining('Global `upload`'))
    },
  )

  it.each([
    ['a computed transformer list', 'transformers: makeTransformers()'],
    ['a shorthand transformer list', 'transformers'],
    ['a spread in the global upload config', '...sharedUpload'],
  ])('leaves %s for manual review', async (_, upload) => {
    const input = `import sharp from 'sharp'
import { buildConfig } from 'payload'
export default buildConfig({
  collections: [{ slug: 'media', fields: [], upload: true }],
  sharp,
  upload: { ${upload} },
})
`
    const result = await runTransformWithNotes({ input })

    expect(result.source).toBe(input)
    expect(result.notes).toContainEqual(expect.stringContaining('manually'))
  })

  it('renames a conflicting import binding and keeps the application function untouched', async () => {
    const input = `import sharp from 'sharp'
import { buildConfig } from 'payload'
const sharpTransformer = () => 'application code'

export default buildConfig({
  collections: [{ slug: 'media', fields: [], upload: true }],
  sharp,
})
`
    const result = await runTransform({ source: input, transform: migrateSharpToTransformer })

    expect(result).toContain('import { sharpTransformer as sharpTransformer2 }')
    expect(result).toContain('transformers: [sharpTransformer2({ sharp })]')
    expect(result).toContain("const sharpTransformer = () => 'application code'")
  })

  it('uses an existing aliased Sharp import and retains an injected dependency', async () => {
    const input = `import sharpBuild from 'sharp'
import { sharpTransformer as st } from '@payloadcms/transformer-sharp'
import { buildConfig } from 'payload'

export default buildConfig({
  collections: [{ slug: 'media', fields: [], upload: true }],
  sharp: sharpBuild,
})
`
    const result = await runTransform({ source: input, transform: migrateSharpToTransformer })

    expect(result).toContain('transformers: [st({ sharp: sharpBuild })]')
    expect(result).toContain('import { sharpTransformer as st }')
    expect(result).not.toContain('  sharp: sharpBuild,')
    expect(await runTransform({ source: result, transform: migrateSharpToTransformer })).toBe(
      result,
    )
  })

  it('moves one beta Sharp instance and its dynamic limits onto the selected upload collections', async () => {
    const input = `import { buildConfig } from 'payload'
import { sharpTransformer } from '@payloadcms/transformer-sharp'
export default buildConfig({
  collections: [
    { slug: 'media', fields: [], upload: true },
    { slug: 'images', fields: [], upload: { crop: true } },
  ],
  upload: {
    abortOnLimit: true,
    transformers: [
      sharpTransformer({
        collections: {
          media: { crop: false, variants: [{ name: 'card', width: 400, fit: 'contain' }] },
        },
        dynamic: { collections: ['media'], maxWidth: 1000 },
      }),
    ],
  },
})
`
    const result = await runTransformWithNotes({ input })

    expect(result.source).toContain("imageSizes: [{ name: 'card', width: 400 }]")
    expect(result.source).toContain('crop: false')
    expect(result.source).toContain(
      "sharpTransformer({ dynamic: { maxWidth: 1000 }, variants: { card: { fit: 'contain' } } })",
    )
    expect(result.source).toContain('transformers: [sharpTransformer()]')
    expect(result.source).toContain('abortOnLimit: true')
    expect(result.source).not.toContain("collections: ['media']")
    expect(
      await runTransform({ source: result.source, transform: migrateSharpToTransformer }),
    ).toBe(result.source)
  })

  it.each(['cover', 'contain'])('keeps native fit %s without inferring Sharp', async (fit) => {
    const input = `import { buildConfig } from 'payload'
export default buildConfig({
  collections: [{
    slug: 'media',
    fields: [],
    upload: { imageSizes: [{ name: 'thumb', width: 400, fit: '${fit}' }] },
  }],
})
`
    const result = await runTransformWithNotes({ input })

    expect(result.source).toBe(input)
    expect(result.notes).toContainEqual(expect.stringContaining('image provider'))
  })

  it.each([
    "fit: 'fill'",
    "fit: 'pad'",
    "position: 'top'",
    "background: '#ffffff'",
    "format: 'webp'",
    'quality: 85',
    "onSmallerImage: 'retain'",
  ])('leaves a plugin size intact and reports unsupported native options (%s)', async (options) => {
    const input = `import { buildConfig } from 'payload'
import { imageService } from './imageService.js'
export default buildConfig({
  collections: [{
    slug: 'media',
    fields: [],
    upload: { imageSizes: [{ name: 'thumb', width: 400, ${options} }] },
  }],
  plugins: [imageService({ collection: 'media' })],
})
`
    const result = await runTransformWithNotes({ input })

    expect(result.source).toBe(input)
    expect(result.notes).toContainEqual(expect.stringContaining('unsupported size options'))
    expect(result.notes).toContainEqual(expect.stringContaining('thumb'))
  })

  it('leaves native contain and named Sharp overrides intact in an already migrated config', async () => {
    const input = `import { buildConfig } from 'payload'
import { sharpTransformer } from '@payloadcms/transformer-sharp'
export default buildConfig({
  collections: [{
    slug: 'media',
    fields: [],
    upload: {
      imageSizes: [{ name: 'thumb', width: 400, fit: 'contain' }],
      transformers: [sharpTransformer({
        variants: { thumb: { position: 'top', onSmallerImage: 'retain', background: '#ffffff', format: 'webp', quality: 85 } },
      })],
    },
  }],
})
`

    expect(await runTransformWithNotes({ input })).toEqual({ notes: [], source: input })
  })

  it('moves padded contain, fill, and other Sharp settings to the named overrides', async () => {
    const input = `import sharp from 'sharp'
import { buildConfig } from 'payload'
export default buildConfig({
  collections: [{
    slug: 'media',
    fields: [],
    upload: {
      imageSizes: [
        { name: 'legacy', width: 400, height: 400, fit: 'contain', position: 'top', background: '#eeeeee' },
        { name: 'card', width: 400, fit: 'fill', onSmallerImage: 'retain', format: 'avif', quality: 85 },
      ],
    },
  }],
  sharp,
})
`
    const result = await runTransformWithNotes({ input })

    expect(result.source).toContain(
      "imageSizes: [{ name: 'legacy', width: 400, height: 400 }, { name: 'card', width: 400 }]",
    )
    expect(result.source).toContain(
      "variants: { legacy: { fit: 'contain', position: 'top', background: '#eeeeee' }, card: { fit: 'fill', onSmallerImage: 'retain', format: 'avif', quality: 85 } }",
    )
    expect(await runTransformWithNotes({ input: result.source })).toEqual({
      notes: [],
      source: result.source,
    })
  })

  it.each([
    "onSmallerImage: 'skip', withoutEnlargement: true",
    "format: 'webp', formatOptions: { format: 'png' }",
    "quality: 85, formatOptions: { format: 'png', options: { quality: 90 } }",
    "fit: 'contain', format: 'webp'",
  ])('leaves conflicting native and legacy settings intact (%s)', async (options) => {
    const input = `import sharp from 'sharp'
import { buildConfig } from 'payload'
export default buildConfig({
  collections: [
    { slug: 'uploads', fields: [], upload: true },
    { slug: 'media', fields: [], upload: { imageSizes: [{ name: 'thumb', width: 400, ${options} }] } },
  ],
  sharp,
})
`
    const result = await runTransformWithNotes({ input })

    expect(result.source).toBe(input)
    expect(result.notes).toContainEqual(expect.stringContaining('conflicting Sharp settings'))
    expect(result.notes).toContainEqual(expect.stringContaining('thumb'))
  })

  it('reports a computed size array and leaves the original config intact', async () => {
    const input = `import { buildConfig } from 'payload'

const imageSizes = makeImageSizes()
export default buildConfig({
  collections: [{ slug: 'media', fields: [], upload: { crop: false, imageSizes } }],
})
`
    const result = await runTransformWithNotes({ input })

    expect(result.source).toBe(input)
    expect(result.notes).toContainEqual(expect.stringContaining('computed image sizes'))
  })

  it('preserves a plugin-provided configuration with native sizes and an existing transformer', async () => {
    const input = `import { buildConfig } from 'payload'
export default buildConfig({
  collections: [{
    slug: 'media',
    fields: [],
    upload: { imageSizes: [{ name: 'thumb' }], transformers: [serviceTransformer()] },
  }]
})
`
    expect(await runTransformWithNotes({ input })).toEqual({ notes: [], source: input })
  })

  it('preserves native sizes when a plugin supplies the image provider', async () => {
    const input = `import { buildConfig } from 'payload'
import { imageService } from './imageService.js'
export default buildConfig({
  collections: [{
    slug: 'media',
    fields: [],
    upload: {
      imageSizes: [{ name: 'thumb', width: 400, fit: 'contain' }],
    },
  }],
  plugins: [imageService({ collection: 'media' })],
})
`
    const result = await runTransformWithNotes({ input })

    expect(result.source).toBe(input)
    expect(result.notes).toContainEqual(expect.stringContaining('image provider'))
  })

  it('recognizes a legacy Sharp option on an image size without a top-level dependency', async () => {
    const input = `import { buildConfig } from 'payload'
export default buildConfig({
  collections: [{
    slug: 'media',
    fields: [],
    upload: { imageSizes: [{ name: 'thumb', width: 400, fit: 'contain', kernel: 'nearest' }] },
  }],
})
`
    const result = await runTransformWithNotes({ input })

    expect(result.source).toContain("imageSizes: [{ name: 'thumb', width: 400 }]")
    expect(result.source).toContain(
      "sharpTransformer({ variants: { thumb: { fit: 'contain', kernel: 'nearest' } } })",
    )
  })

  it('rejects partial migration when a collection is returned from a factory', async () => {
    const input = `import { buildConfig } from 'payload'
import sharp from 'sharp'
export default buildConfig({
  collections: [createMedia()],
  sharp,
})
`
    const result = await runTransformWithNotes({ input })

    expect(result.source).toBe(input)
    expect(result.notes).toContainEqual(
      expect.stringContaining('Could not resolve collection \`createMedia()\`'),
    )
  })

  it('flags a collection spread that could supply its upload config', async () => {
    const input = `import { buildConfig } from 'payload'
import sharp from 'sharp'
export default buildConfig({
  collections: [{ ...sharedMedia, slug: 'media', fields: [] }],
  sharp,
})
`
    const result = await runTransformWithNotes({ input })

    expect(result.source).toBe(input)
    expect(result.notes).toContainEqual(expect.stringContaining('spread'))
  })

  it('migrates an imported collection and keeps its locally scoped Sharp processing properties', async () => {
    const files = {
      '/collections/Media.ts': `import type { CollectionConfig } from 'payload'
const formatOptions = { format: 'jpeg' } as const
export const Media = {
  slug: 'media',
  fields: [],
  upload: {
    crop: false,
    imageSizes: [{ name: 'thumbnail', width: 300 }],
    formatOptions,
  },
} satisfies CollectionConfig
`,
      '/payload.config.ts': splitConfig({ importPath: './collections/Media.js' }),
    }
    const { filesChanged, sources } = await runTransformOnFiles({ files })

    expect(sources['/collections/Media.ts']).toMatch(/import sharp from ['"]sharp['"]/)
    expect(sources['/collections/Media.ts']).toContain('sharpTransformer({ formatOptions, sharp })')
    expect(sources['/collections/Media.ts']).toContain(
      "imageSizes: [{ name: 'thumbnail', width: 300 }]",
    )
    expect(sources['/collections/Media.ts']).toContain('crop: false')
    expect(sources['/payload.config.ts']).not.toContain('  sharp,\n')
    expect(filesChanged).toEqual(expect.arrayContaining(Object.keys(files)))
    expect((await runTransformOnFiles({ files: sources })).filesChanged).toEqual([])
  })
})
