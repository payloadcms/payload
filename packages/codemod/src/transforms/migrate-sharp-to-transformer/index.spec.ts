import type { PackageJsonFile } from '../../types.js'

import { readFile } from 'node:fs/promises'
import { Project } from 'ts-morph'
import { describe, expect, it } from 'vitest'

import { runTransform } from '../../utils/test-helpers.js'
import { migrateSharpToTransformer } from './index.js'

const fixture = (name: string) => readFile(new URL(name, import.meta.url), 'utf8')

async function transformFiles({
  files,
  packageJsons = [],
}: {
  files: Record<string, string>
  packageJsons?: PackageJsonFile[]
}) {
  const project = new Project({ useInMemoryFileSystem: true })
  for (const [path, source] of Object.entries(files)) {
    project.createSourceFile(path, source)
  }
  const { filesChanged, notes = [] } = await migrateSharpToTransformer.apply({
    packageJsons,
    project,
  })

  return {
    filesChanged,
    notes,
    sources: Object.fromEntries(
      project.getSourceFiles().map((file) => [file.getFilePath(), file.getFullText()]),
    ),
  }
}

async function expectManualReview({ input, note }: { input: string; note: string }) {
  const sources = { '/payload.config.ts': input }

  expect(await transformFiles({ files: sources })).toEqual({
    filesChanged: [],
    notes: [expect.stringContaining(note)],
    sources,
  })
}

describe('migrate-sharp-to-transformer', () => {
  it('migrates static v3 Sharp options and is idempotent', async () => {
    const input = await fixture('basic.input.ts')
    const output = await fixture('basic.output.ts')
    const transform = migrateSharpToTransformer
    const sources = { '/payload.config.ts': output }

    expect(await runTransform({ source: input, transform })).toBe(output)
    expect(await transformFiles({ files: sources })).toEqual({
      filesChanged: [],
      notes: [],
      sources,
    })
  })

  it('leaves unrelated code unchanged', async () => {
    const input = await fixture('no-match.input.ts')
    const sources = { '/unrelated.ts': input }

    expect(await transformFiles({ files: sources })).toEqual({
      filesChanged: [],
      notes: [],
      sources,
    })
  })

  it('leaves a custom global transformer and the other global upload options unchanged', async () => {
    const input = await fixture('existing-transformers.input.ts')

    await expectManualReview({ input, note: 'Move global `upload.transformers`' })
  })

  it('leaves a config with both a beta Sharp transformer and v3 Sharp options unchanged', async () => {
    const input = `import sharp from 'sharp'
import { buildConfig } from 'payload'
import { sharpTransformer } from '@payloadcms/transformer-sharp'
export default buildConfig({
  collections: [{ slug: 'media', upload: true }],
  sharp,
  upload: {
    abortOnLimit: true,
    transformers: [sharpTransformer({ collections: { media: { crop: false } } })],
  },
})
`

    await expectManualReview({ input, note: 'Move global `upload.transformers`' })
  })

  it('reports an indirect global upload config without changing it', async () => {
    const input = `import { buildConfig } from 'payload'
const upload = { transformers: [customTransformer()] }
export default buildConfig({ collections: [{ slug: 'media', upload: true }], upload })
`

    await expectManualReview({ input, note: 'Global `upload`' })
  })

  it('moves padded contain and Sharp processing options while preserving native settings', async () => {
    const input = `import sharpBuild from 'sharp'
import { sharpTransformer as st } from '@payloadcms/transformer-sharp'
import { buildConfig as config } from 'payload'
const Media = {
  slug: 'media',
  upload: {
    crop: false,
    focalPoint: false,
    imageSizes: [
      { name: 'card', width: 400, height: 400, fit: 'contain', position: 'top', background: '#eeeeee' },
      // Small previews also appear in the admin list.
      { name: 'thumb', width: 200, formatOptions: { format: 'webp' } },
    ],
  },
}
export default config({ collections: [Media], sharp: sharpBuild, upload: { abortOnLimit: true } })
`
    const result = await runTransform({ source: input, transform: migrateSharpToTransformer })

    expect(result).toContain('crop: false')
    expect(result).toContain('focalPoint: false')
    expect(result).toContain('upload: { abortOnLimit: true }')
    expect(result).toContain("{ name: 'card', width: 400, height: 400 }")
    expect(result).toContain(
      "// Small previews also appear in the admin list.\n      { name: 'thumb', width: 200 }",
    )
    expect(result).toContain(
      "st({ sharp: sharpBuild, variants: { card: { fit: 'contain', position: 'top', background: '#eeeeee' }, thumb: { formatOptions: { format: 'webp' } } } })",
    )
    expect(result).not.toContain('collections: [Media], sharp:')
  })

  it('migrates an imported collection and keeps its locally scoped options', async () => {
    const files = {
      '/collections/Media.ts': `import type { CollectionConfig } from 'payload'
const formatOptions = { format: 'jpeg' } as const
export const Media = {
  slug: 'media',
  upload: { imageSizes: [{ name: 'thumbnail', width: 300 }], formatOptions },
} satisfies CollectionConfig
`,
      '/payload.config.ts': `import { buildConfig } from 'payload'
import sharp from 'sharp'
import { Media } from './collections/Media.js'
export default buildConfig({ collections: [Media], sharp })
`,
    }
    const { filesChanged, sources } = await transformFiles({
      files,
      packageJsons: [{ data: {}, path: '/package.json' }],
    })

    expect(sources['/collections/Media.ts']).toMatch(/import sharp from ['"]sharp['"]/)
    expect(sources['/collections/Media.ts']).toContain('sharpTransformer({ formatOptions, sharp })')
    expect(sources['/collections/Media.ts']).toContain(
      "imageSizes: [{ name: 'thumbnail', width: 300 }]",
    )
    expect(sources['/payload.config.ts']).not.toContain('[Media], sharp')
    expect(sources['/payload.config.ts']).not.toContain("from 'sharp'")
    expect(filesChanged.sort()).toEqual(Object.keys(files))
    expect((await transformFiles({ files: sources })).filesChanged).toEqual([])

    const withReference = await transformFiles({
      files: {
        ...files,
        '/payload.config.ts': `${files['/payload.config.ts']}export const version = sharp.versions.sharp\n`,
      },
    })
    expect(withReference.sources['/payload.config.ts']).toContain("import sharp from 'sharp'")
  })

  it('migrates collection Sharp options without a top-level dependency', async () => {
    const input = `import { buildConfig } from 'payload'
export default buildConfig({
  collections: [{ slug: 'media', upload: {
    formatOptions: { format: 'webp' },
    withMetadata: async () => Boolean(process.env.KEEP_METADATA),
  } }],
})
`

    expect(await runTransform({ source: input, transform: migrateSharpToTransformer })).toContain(
      "transformers: [sharpTransformer({ formatOptions: { format: 'webp' }, withMetadata: async () => Boolean(process.env.KEEP_METADATA) })]",
    )
  })

  it.each([
    "resizeOptions: { width: ++width }, imageSizes: [{ name: 'thumb', width }]",
    "imageSizes: [{ name: 'thumb', quality: ++width, width }]",
  ])('leaves options whose evaluation affects a native size unchanged', async (upload) => {
    const input = `import { buildConfig } from 'payload'
import sharp from 'sharp'
let width = 100
export default buildConfig({
  collections: [{ slug: 'media', upload: { ${upload} } }],
  sharp,
})
`

    await expectManualReview({ input, note: 'computed Sharp option' })
  })

  it.each([
    'resizeOptions: (() => { config({}); return { width: 100 } })()',
    'withMetadata: async () => { config({}); return true }',
  ])('leaves a moved option that contains another buildConfig call unchanged', async (option) => {
    const sources = {
      '/a.ts': `import { buildConfig } from 'payload'
import sharp from 'sharp'
import { Media } from './media.js'
export default buildConfig({ collections: [Media], sharp })
`,
      '/media.ts': `import { buildConfig as config } from 'payload'
export const Media = { slug: 'media', upload: { ${option} } }
`,
    }

    expect(await transformFiles({ files: sources })).toEqual({
      filesChanged: [],
      notes: [expect.stringContaining('computed Sharp option')],
      sources,
    })
  })

  it('leaves a collection with an upload assignment outside its declaration unchanged', async () => {
    const input = `import { buildConfig } from 'payload'
import sharp from 'sharp'
const Media = { slug: 'media', fields: [], upload: { imageSizes: [{ name: 'thumb', width: 400 }] } }
Media.upload = { imageSizes: [{ name: 'large', width: 800 }] }
export default buildConfig({ collections: [Media], sharp })
`

    await expectManualReview({ input, note: 'other references' })
  })

  it('leaves a shared collection unchanged when one config uses it indirectly', async () => {
    const sources = {
      '/media.ts': "export const Media = { slug: 'media', fields: [], upload: true }",
      '/first.ts': `import { buildConfig } from 'payload'
import sharp from 'sharp'
import { Media } from './media.js'
export default buildConfig({ collections: [Media], sharp })
`,
      '/second.ts': `import { buildConfig } from 'payload'
import { Media } from './media.js'
const collections = [Media]
export default buildConfig({ collections })
`,
    }

    expect(await transformFiles({ files: sources })).toEqual({
      filesChanged: [],
      notes: [
        expect.stringContaining('other references'),
        expect.stringContaining('computed or indirect'),
      ],
      sources,
    })
  })

  it('leaves a collection in a different package unchanged', async () => {
    const sources = {
      '/apps/site/payload.config.ts': `import { buildConfig } from 'payload'
import sharp from 'sharp'
import { Media } from '../../packages/content/media.js'
export default buildConfig({ collections: [Media], sharp })
`,
      '/packages/content/media.ts':
        "export const Media = { slug: 'media', fields: [], upload: true }",
    }
    const packageJsons = [
      { data: { dependencies: { sharp: '^0.34.0' } }, path: '/apps/site/package.json' },
      { data: {}, path: '/packages/content/package.json' },
    ]

    expect(await transformFiles({ files: sources, packageJsons })).toEqual({
      filesChanged: [],
      notes: [expect.stringContaining('different package')],
      sources,
    })
  })

  it('leaves native sizes and plugin-provided transformers unchanged', async () => {
    const input = `import { buildConfig } from 'payload'
export default buildConfig({
  collections: [
    { slug: 'media', upload: { imageSizes: [{ name: 'thumb', width: 400, fit: 'contain' }] } },
    { slug: 'posters', upload: { imageSizes: [{ name: 'poster' }], transformers: [customTransformer()] } },
  ],
  plugins: [customPlugin()],
})
`
    const sources = { '/payload.config.ts': input }

    expect(await transformFiles({ files: sources })).toEqual({
      filesChanged: [],
      notes: [],
      sources,
    })
  })

  it('reports non-native size options when no Sharp dependency is configured', async () => {
    const input = `import { buildConfig } from 'payload'
export default buildConfig({
  collections: [{ slug: 'media', upload: {
    imageSizes: [{ name: 'card', width: 400, fit: 'contain', kernel: 'nearest' }],
  } }],
})
`

    await expectManualReview({ input, note: 'image provider' })
  })

  it.each([
    ['createMedia()', 'Could not resolve collection'],
    ["{ slug: 'media', ...sharedMedia }", 'spread'],
    ["{ slug: 'media', upload: getUpload() }", 'computed upload'],
    ["{ slug: 'media', upload: { transformers: [customTransformer()] } }", 'existing transformers'],
    ["{ slug: 'media', upload: { imageSizes: getSizes() } }", 'computed image sizes'],
    ["{ slug: 'media', upload: { imageSizes: [{ name: 'thumb', fit: getFit() }] } }", 'thumb'],
    ["{ slug: 'media', upload: { imageSizes: [{ name: 'thumb', fit: 'pad' }] } }", 'thumb'],
    [
      "{ slug: 'media', upload: { imageSizes: [{ name: 'thumb', format: 'webp', formatOptions: { format: 'png' } }] } }",
      'conflicting Sharp settings',
    ],
    ["{ slug: 'media', upload: { imageSizes: [{ name: 'thumb' }, { name: 'thumb' }] } }", 'thumb'],
  ])('keeps the whole config unchanged when it cannot migrate %s', async (collection, note) => {
    const input = `import sharp from 'sharp'
import { buildConfig } from 'payload'
export default buildConfig({
  collections: [{ slug: 'uploads', upload: true }, ${collection}],
  sharp,
})
`

    await expectManualReview({ input, note })
  })

  it('leaves an ambiguous transformer import binding for manual review', async () => {
    const input = `import sharp from 'sharp'
import { buildConfig } from 'payload'
import { sharpTransformer as st } from '@payloadcms/transformer-sharp'
export function makeConfig(st: unknown) {
  return buildConfig({ collections: [{ slug: 'media', upload: true }], sharp })
}
`

    await expectManualReview({ input, note: 'shadowed' })
  })
})
