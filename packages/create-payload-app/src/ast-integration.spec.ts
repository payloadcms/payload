import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import * as fs from 'fs'
import * as fse from 'fs-extra'
import * as path from 'path'
import * as os from 'os'
import { Project, ts } from 'ts-morph'
import { configurePayloadConfig } from './lib/configure-payload-config'
import type { DbType, StorageAdapterType } from './types'
import { DB_ADAPTER_CONFIG, STORAGE_ADAPTER_CONFIG } from './lib/ast/adapter-config'

interface TestCase {
  name: string
  template: string
  dbType: DbType
  storageAdapter: StorageAdapterType
}

const TEST_CASES: TestCase[] = [
  {
    name: 'blank + mongodb + localDisk',
    template: 'blank',
    dbType: 'mongodb',
    storageAdapter: 'localDisk',
  },
  {
    name: 'blank + postgres + vercelBlobStorage',
    template: 'blank',
    dbType: 'postgres',
    storageAdapter: 'vercelBlobStorage',
  },
  {
    name: 'website + mongodb + s3Storage',
    template: 'website',
    dbType: 'mongodb',
    storageAdapter: 's3Storage',
  },
  {
    name: 'website + postgres + localDisk',
    template: 'website',
    dbType: 'postgres',
    storageAdapter: 'localDisk',
  },
  {
    name: 'ecommerce + mongodb + localDisk',
    template: 'ecommerce',
    dbType: 'mongodb',
    storageAdapter: 'localDisk',
  },
  {
    // r2Storage is not covered here: its config reads the `cloudflare` binding, which only
    // the with-cloudflare-d1 template defines
    name: 'ecommerce + postgres + gcsStorage',
    template: 'ecommerce',
    dbType: 'postgres',
    storageAdapter: 'gcsStorage',
  },
]

const repoRoot = path.resolve(__dirname, '../../..')

const WORKSPACE_PACKAGE_PATHS = {
  '@payloadcms/*': [path.join(repoRoot, 'packages/*/src/index.ts')],
  payload: [path.join(repoRoot, 'packages/payload/src/index.ts')],
}

describe('AST Integration Tests', () => {
  let tempDir: string
  const templatesRoot = path.join(repoRoot, 'templates')

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'payload-ast-integration-'))
  })

  afterEach(() => {
    if (tempDir && fs.existsSync(tempDir)) {
      fs.rmSync(tempDir, { recursive: true, force: true })
    }
  })

  const sharpImport = "import { sharpTransformer } from '@payloadcms/transformer-sharp'"
  const mediaImport = "import { Media } from '../Media'"
  const media =
    "export const Media = { slug: 'media', fields: [], upload: { transformers: [sharpTransformer()] } }"

  async function removeSharpFromProject({
    collections = '[Media]',
    configImports = mediaImport,
    files = {},
  }: {
    collections?: string
    configImports?: string
    files?: Record<string, string>
  }) {
    const sources = {
      'package.json': JSON.stringify({
        dependencies: { '@payloadcms/transformer-sharp': '4.0.0-beta.14', sharp: '^0.34.0' },
      }),
      'src/payload.config.ts': `import { buildConfig } from 'payload'
${configImports}
export default buildConfig({ collections: ${collections} })
`,
      ...files,
    }
    fs.mkdirSync(path.join(tempDir, 'src'))
    for (const [file, contents] of Object.entries(sources)) {
      fs.writeFileSync(path.join(tempDir, file), contents)
    }
    await configurePayloadConfig({
      dbType: 'sqlite',
      projectDirOrConfigPath: { projectDir: tempDir },
      sharp: false,
    })
    const output: Record<string, string> = {}
    for (const file of Object.keys(sources)) {
      output[file] = fs.readFileSync(path.join(tempDir, file), 'utf-8')
    }
    return { output, sources }
  }

  it.each([
    {
      name: 'another potential size provider',
      collections:
        "[{ slug: 'media', upload: { imageSizes: [{ name: 'thumb', width: 100 }], transformers: [sharpTransformer(), otherTransformer()] } }]",
      configImports: sharpImport,
    },
    {
      name: 'an indirect Sharp stage',
      files: {
        'Media.ts': `${sharpImport}\nconst stage = sharpTransformer()\nexport const Media = { slug: 'media', upload: { transformers: [stage] } }`,
      },
    },
    {
      name: 'an unresolved collections list',
      collections: 'getCollections(Media)',
      files: { 'Media.ts': `${sharpImport}\n${media}` },
    },
    {
      name: 'a Sharp require outside the config dependency tree',
      collections: '[]',
      configImports: '',
      files: { 'image.cjs': "module.exports = require('sharp')" },
    },
  ])('keeps the project intact when it finds $name', async (fixture) => {
    const { output, sources } = await removeSharpFromProject(fixture)
    expect(output).toEqual(sources)
  })

  it('removes Sharp from a sibling collection and keeps unrelated stages with no sizes', async () => {
    const { output } = await removeSharpFromProject({
      files: {
        'Media.ts': `${sharpImport}
export const Media = {
  slug: 'media',
  upload: { imageSizes: [], transformers: [sharpTransformer(), otherTransformer()] },
}`,
      },
    })
    expect(output['Media.ts']).toContain('otherTransformer()')
    expect(output['Media.ts']).not.toContain('sharpTransformer')
    expect(output['package.json']).not.toContain('sharp')
  })

  it('removes Sharp from the blank template config and dependencies', async () => {
    copyTemplate({ projectDir: tempDir, templateDir: path.join(templatesRoot, 'blank') })

    await configurePayloadConfig({
      dbType: 'sqlite',
      projectDirOrConfigPath: { projectDir: tempDir },
      sharp: false,
    })

    const config = fs.readFileSync(path.join(tempDir, 'src', 'payload.config.ts'), 'utf-8')
    const media = fs.readFileSync(path.join(tempDir, 'src', 'collections', 'Media.ts'), 'utf-8')
    const manifest = fs.readFileSync(path.join(tempDir, 'package.json'), 'utf-8')
    expect(config).toContain('sqliteAdapter')
    expect(media).toContain('upload: true')
    expect(media).not.toContain('@payloadcms/transformer-sharp')
    expect(manifest).toContain('@payloadcms/db-sqlite')
    expect(manifest).not.toContain('@payloadcms/transformer-sharp')
  })

  describe.each(TEST_CASES)('$name', ({ template, dbType, storageAdapter }) => {
    it('successfully applies AST transformations', async () => {
      // Setup: Copy template to temp directory
      const templateDir = path.join(templatesRoot, template)
      const testProjectDir = path.join(tempDir, template)

      if (!fs.existsSync(templateDir)) {
        throw new Error(`Template ${template} not found at ${templateDir}`)
      }

      copyTemplate({ projectDir: testProjectDir, templateDir })

      const payloadConfigPath = path.join(testProjectDir, 'src', 'payload.config.ts')
      const packageJsonPath = path.join(testProjectDir, 'package.json')

      // Verify files exist before transformation
      expect(fs.existsSync(payloadConfigPath)).toBe(true)
      expect(fs.existsSync(packageJsonPath)).toBe(true)

      // Apply transformations
      await configurePayloadConfig({
        dbType,
        storageAdapter,
        projectDirOrConfigPath: { projectDir: testProjectDir },
      })

      // Verify payload.config.ts transformations
      const configContent = fs.readFileSync(payloadConfigPath, 'utf-8')

      // Check database adapter import
      const dbConfig = DB_ADAPTER_CONFIG[dbType]
      expect(configContent).toContain(`from '${dbConfig.packageName}'`)
      expect(configContent).toContain(`import { ${dbConfig.adapterName} }`)

      // Check database adapter config
      expect(configContent).toMatch(new RegExp(`db:\\s*${dbConfig.adapterName}\\(`))

      // Check storage adapter if not localDisk
      if (storageAdapter !== 'localDisk') {
        const storageConfig = STORAGE_ADAPTER_CONFIG[storageAdapter]

        if (storageConfig.packageName && storageConfig.adapterName) {
          expect(configContent).toContain(`from '${storageConfig.packageName}'`)
          expect(configContent).toContain(`import { ${storageConfig.adapterName} }`)
          expect(configContent).toContain(`${storageConfig.adapterName}(`)
        }
      }

      // Check that old mongodb adapter is removed if we switched to postgres
      if (dbType === 'postgres') {
        expect(configContent).not.toContain('@payloadcms/db-mongodb')
        expect(configContent).not.toContain('mongooseAdapter')
      }

      // Check that storage adapter was added to the storage array
      if (storageAdapter !== 'localDisk') {
        const { adapterName } = STORAGE_ADAPTER_CONFIG[storageAdapter]
        expect(configContent).toMatch(new RegExp(`storage:\\s*\\[[\\s\\S]*${adapterName}\\(`))
      }

      // Verify package.json transformations
      const packageJson = JSON.parse(fs.readFileSync(packageJsonPath, 'utf-8'))

      // Check that correct db adapter package is in dependencies
      expect(packageJson.dependencies[dbConfig.packageName]).toBeDefined()

      // Check that old db adapters are removed
      Object.entries(DB_ADAPTER_CONFIG).forEach(([key, config]) => {
        if (key !== dbType && config.packageName !== dbConfig.packageName) {
          expect(packageJson.dependencies[config.packageName]).toBeUndefined()
        }
      })

      // Note: Storage adapter dependencies are NOT automatically added to package.json
      // by configurePayloadConfig - only the payload.config.ts is updated.
      // This is expected behavior as storage adapters are typically installed separately.

      // Verify file is valid TypeScript (basic syntax check)
      expect(configContent).toContain('buildConfig')
      expect(configContent).toContain('export default')

      // Verify no placeholder comments remain
      expect(configContent).not.toContain('database-adapter-import')
      expect(configContent).not.toContain('database-adapter-config-start')
      expect(configContent).not.toContain('storage-adapter-placeholder')
    })

    it('generates a payload.config.ts that type-checks against payload', async () => {
      const testProjectDir = path.join(tempDir, template)
      copyTemplate({ projectDir: testProjectDir, templateDir: path.join(templatesRoot, template) })

      await configurePayloadConfig({
        dbType,
        storageAdapter,
        projectDirOrConfigPath: { projectDir: testProjectDir },
      })

      const errors = getPayloadConfigTypeErrors({ projectDir: testProjectDir })

      expect(errors).toEqual([])
    }, 120_000)
  })
})

function copyTemplate({
  projectDir,
  templateDir,
}: {
  projectDir: string
  templateDir: string
}): void {
  fse.copySync(templateDir, projectDir, {
    filter: (source) => !['.next', 'node_modules'].includes(path.basename(source)),
  })
}

/**
 * Type-checks the project's payload.config.ts with the project's tsconfig, resolving
 * `payload` and `@payloadcms/*` to workspace sources so no build is needed.
 * Only errors in payload.config.ts are returned. Imported template files are not checked.
 */
function getPayloadConfigTypeErrors({ projectDir }: { projectDir: string }): string[] {
  const project = new Project({
    skipAddingFilesFromTsConfig: true,
    tsConfigFilePath: path.join(projectDir, 'tsconfig.json'),
  })
  project.compilerOptions.set({
    paths: { ...project.compilerOptions.get().paths, ...WORKSPACE_PACKAGE_PATHS },
    typeRoots: [path.join(repoRoot, 'node_modules/@types')],
    types: ['node'],
  })

  const sourceFile = project.addSourceFileAtPath(path.join(projectDir, 'src', 'payload.config.ts'))
  project.resolveSourceFileDependencies()

  const program = project.getProgram()
  return [
    ...program.getSyntacticDiagnostics(sourceFile),
    ...program.getSemanticDiagnostics(sourceFile),
  ].map((diagnostic) => {
    const message = ts.flattenDiagnosticMessageText(diagnostic.compilerObject.messageText, '\n')
    return `line ${diagnostic.getLineNumber()}: TS${diagnostic.getCode()}: ${message}`
  })
}
