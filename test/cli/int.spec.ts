import { access, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect } from 'vitest'

import type { TestFileServer } from '../__helpers/shared/startTestFileServer.js'

import { test } from '../__helpers/int/vitest.js'
import { startTestFileServer } from '../__helpers/shared/startTestFileServer.js'

const dirname = path.dirname(fileURLToPath(import.meta.url))
const CLI_COMMAND_TEST_TIMEOUT = 180_000
const generatedDirectory = path.resolve(dirname, 'generated')
const documentsFile = path.resolve(generatedDirectory, 'documents.json')
const importMapFile = path.resolve(generatedDirectory, 'importMap.js')
const inputFile = path.resolve(generatedDirectory, 'input.json')
const migrationsDirectory = path.resolve(dirname, 'migrations')
const schemaFile = path.resolve(dirname, 'payload-generated-schema.ts')
const scriptOutputFile = path.resolve(generatedDirectory, 'script-output.txt')
const typesFile = path.resolve(generatedDirectory, 'payload-types.ts')
const uploadFile = path.resolve(dirname, '../uploads/image.png')
const whereFile = path.resolve(generatedDirectory, 'where.json')
const initialCLIEnvironment = {
  PAYLOAD_CLI_JSON: process.env.PAYLOAD_CLI_JSON,
  PAYLOAD_TEST_CLI_CONFIG_LOG: process.env.PAYLOAD_TEST_CLI_CONFIG_LOG,
}

test.suite('CLI', { config: './config.ts' }, () => {
  const uploadServers: TestFileServer[] = []

  test.beforeEach(async () => {
    restoreCLIEnvironment()
    await resetCLIArtifacts()
  })

  test.afterEach(async () => {
    await Promise.all(uploadServers.map(({ close }) => close()))
    uploadServers.length = 0
  })

  test.afterAll(async () => {
    await rm(generatedDirectory, { force: true, recursive: true })
    await rm(migrationsDirectory, { force: true, recursive: true })
    await rm(schemaFile, { force: true })
    restoreCLIEnvironment()
  })

  test(
    '--json build --no-types -- --help',
    async ({ cli }) => {
      await expect(access(importMapFile)).rejects.toThrow()

      const output = await cli('--json build --no-types -- --help')

      await expect(readFile(importMapFile, 'utf8')).resolves.toContain('export const importMap')
      expect(`${output.stdout}\n${output.stderr}`).toContain('Usage:')

      expect(JSON.parse(output.stdout)).toMatchObject({
        command: 'build',
        success: true,
      })
    },
    CLI_COMMAND_TEST_TIMEOUT,
  )

  test('build --help', async ({ cli }) => {
    await expect(access(importMapFile)).rejects.toThrow()

    const output = await cli('build --help')

    expect(`${output.stdout}\n${output.stderr}`).toContain('Usage: payload build')
    await expect(access(importMapFile)).rejects.toThrow()
  })

  test.options(
    'generate:db-schema --no-log --json',
    { db: 'drizzle' },
    async ({ cli }) => {
      await expect(access(schemaFile)).rejects.toThrow()

      const output = await cli('generate:db-schema --no-log --json')

      await expect(readFile(schemaFile, 'utf8')).resolves.toContain('export const pages')

      expect(JSON.parse(output.stdout)).toMatchObject({
        command: 'generate:db-schema',
        result: { outputFile: schemaFile },
        success: true,
      })
    },
    CLI_COMMAND_TEST_TIMEOUT,
  )

  test.options('generate:db-schema --help', { db: 'drizzle' }, async ({ cli }) => {
    await expect(access(schemaFile)).rejects.toThrow()

    const output = await cli('generate:db-schema --help')

    expect(`${output.stdout}\n${output.stderr}`).toContain('Usage: payload generate:db-schema')
    await expect(access(schemaFile)).rejects.toThrow()
  })

  test('generate:importmap --json', async ({ cli }) => {
    await expect(access(importMapFile)).rejects.toThrow()

    const output = await cli('generate:importmap --json')

    await expect(readFile(importMapFile, 'utf8')).resolves.toContain('export const importMap')

    expect(JSON.parse(output.stdout)).toMatchObject({
      command: 'generate:importmap',
      result: {
        outputFile: importMapFile,
        written: true,
      },
      success: true,
    })
  })

  test('generate:importmap --help', async ({ cli }) => {
    await expect(access(importMapFile)).rejects.toThrow()

    const output = await cli('generate:importmap --help')

    expect(`${output.stdout}\n${output.stderr}`).toContain('Usage: payload generate:importmap')
    await expect(access(importMapFile)).rejects.toThrow()
  })

  test('generate:types --json', async ({ cli }) => {
    await expect(access(typesFile)).rejects.toThrow()

    const output = await cli('generate:types --json')

    await expect(readFile(typesFile, 'utf8')).resolves.toContain('export interface Page')

    expect(JSON.parse(output.stdout)).toMatchObject({
      command: 'generate:types',
      result: {
        outputFile: typesFile,
        written: true,
      },
      success: true,
    })
  })

  test('generate:types --help', async ({ cli }) => {
    await expect(access(typesFile)).rejects.toThrow()

    const output = await cli('generate:types --help')

    expect(`${output.stdout}\n${output.stderr}`).toContain('Usage: payload generate:types')
    await expect(access(typesFile)).rejects.toThrow()
  })

  test('help --json', async ({ cli }) => {
    const output = await cli('help --json')

    const response = JSON.parse(output.stdout) as CLIOutput<{
      commands: Array<{ name: string }>
      globalOptions: Array<{ flags: string }>
    }>

    expect(response).toMatchObject({ command: 'help', success: true })
    expect(response.result.commands.map(({ name }) => name)).toEqual(
      expect.arrayContaining([
        'build',
        'generate:db-schema',
        'generate:importmap',
        'generate:types',
        'help',
        'hello',
        'info',
        'jobs:handle-schedules',
        'jobs:run',
        'migrate',
        'migrate:create',
        'migrate:down',
        'migrate:fresh',
        'migrate:refresh',
        'migrate:reset',
        'migrate:status',
        'run',
      ]),
    )
    expect(response.result.globalOptions.map(({ flags }) => flags)).toContain('--no-json')
    expect(response.result.globalOptions.map(({ flags }) => flags)).not.toContain('--json')
  })

  test('help --help', async ({ cli }) => {
    const output = await cli('help --help')

    expect(`${output.stdout}\n${output.stderr}`).toContain('Usage: payload help')
  })

  test('help --no-json', async ({ cli }) => {
    process.env.PAYLOAD_CLI_JSON = '1'

    const output = await cli('help --no-json')

    expect(output.stdout).toContain('--json')
    expect(output.stdout).not.toContain('--no-json')
  })

  test('--help (PAYLOAD_CLI_JSON=1)', async ({ cli }) => {
    process.env.PAYLOAD_CLI_JSON = '1'

    const output = await cli('--help')
    const response = JSON.parse(output.stdout) as CLIOutput<{
      globalOptions: Array<{ flags: string }>
    }>

    expect(response.result.globalOptions.map(({ flags }) => flags)).toContain('--no-json')
    expect(response.result.globalOptions.map(({ flags }) => flags)).not.toContain('--json')
  })

  test('payload', async ({ cli }) => {
    const output = await cli('')

    expect(output.stdout).toContain('Manage and operate a local Payload project.')
    expect(output.stdout).toContain('--json')
    expect(output.stdout).not.toContain('--no-json')
  })

  test('payload (PAYLOAD_CLI_JSON=1)', async ({ cli }) => {
    process.env.PAYLOAD_CLI_JSON = '1'

    const output = await cli('')

    expect(output.stdout).toContain('--no-json')
    expect(output.stdout).not.toContain('--json')
  })

  test('info --json', async ({ cli }) => {
    const output = await cli('info --json')

    expect(JSON.parse(output.stdout)).toMatchObject({
      command: 'info',
      result: {
        binaries: { node: process.versions.node },
        packages: expect.arrayContaining([expect.objectContaining({ name: 'payload' })]),
      },
      success: true,
    })
  })

  test('info --help', async ({ cli }) => {
    const output = await cli('info --help')

    expect(`${output.stdout}\n${output.stderr}`).toContain('Usage: payload info')
  })

  test('info --help --json', async ({ cli }) => {
    const helpOptionOutput = await cli('info --help --json')
    const helpCommandOutput = await cli('help info --json')

    expect(JSON.parse(helpOptionOutput.stdout)).toEqual(JSON.parse(helpCommandOutput.stdout))
  })

  test('info (PAYLOAD_CLI_JSON=1)', async ({ cli }) => {
    process.env.PAYLOAD_CLI_JSON = '1'
    process.env.PAYLOAD_TEST_CLI_CONFIG_LOG = 'true'

    const output = await cli('info')

    expect(JSON.parse(output.stdout)).toMatchObject({
      command: 'info',
      success: true,
    })
    expect(output.stderr).toContain('Loading CLI config.')
  })

  test('info --no-json', async ({ cli }) => {
    process.env.PAYLOAD_CLI_JSON = '1'

    const output = await cli('info --no-json')

    expect(output.stdout).toContain('Binaries:')
    expect(output.stdout).not.toContain('"command":"info"')
  })

  test('info --help --no-json', async ({ cli }) => {
    process.env.PAYLOAD_CLI_JSON = '1'

    const output = await cli('info --help --no-json')

    expect(`${output.stdout}\n${output.stderr}`).toContain('Usage: payload info')
    expect(output.stdout).not.toContain('"command":"help"')
  })

  test('createDocuments --help', async ({ cli }) => {
    const output = await cli('createDocuments --help')
    const help = output.stdout.replace(/\s+/g, ' ')

    expect(help).toContain('--slug <slug> The target slug. (required)')
    expect(help).toContain(
      '--documents <json|@file> A JSON array of {"data": {...}, "file"?: ...} objects. (required)',
    )
    expect(help.indexOf('--documents')).toBeLessThan(help.indexOf('--depth'))
    expect(help).toContain(
      '--depth <number> How many levels deep to populate relationships. (default: 0)',
    )
    expect(help).toContain('--override-access <true|false> Bypass access control. (default: true)')
    expect(help).toContain(
      '--returning Return complete documents instead of only their IDs. (default: false)',
    )
    expect(help).toContain('A JSON array of {"data": {...}, "file"?: ...} objects.')
    expect(help).toContain('Examples:')
    expect(help).toContain(
      `payload createDocuments --slug posts --documents '[{"data":{"title":"First post"}}]'`,
    )
    expect(help).toContain('payload createDocuments --input @create-posts.json')
  })

  test('createDocuments --help --json', async ({ cli }) => {
    const output = await cli('createDocuments --help --json')

    expect(JSON.parse(output.stdout)).toMatchObject({
      command: 'help',
      result: {
        command: {
          name: 'createDocuments',
          examples: [
            `payload createDocuments --slug posts --documents '[{"data":{"title":"First post"}}]'`,
            'payload createDocuments --input @create-posts.json',
          ],
          inputSchema: {
            properties: {
              documents: {
                description: 'A JSON array of {"data": {...}, "file"?: ...} objects.',
              },
              overwriteExistingFiles: {},
              returning: { default: false },
              showHiddenFields: {},
            },
          },
        },
      },
      success: true,
    })
  })

  test(`createDocuments --slug pages --documents '[{"data":{"title":"not created"}}]' --select '{"title":true}' --json`, async ({
    cli,
    payload,
  }) => {
    const output = await cli({
      command: `createDocuments --slug pages --documents '[{"data":{"title":"not created"}}]' --select '{"title":true}' --json`,
      reject: false,
    })
    const pages = await payload.count({
      collection: 'pages',
      overrideAccess: true,
      where: { title: { equals: 'not created' } },
    })

    expect(output.exitCode).toBe(1)
    expect(pages.totalDocs).toBe(0)
    expect(JSON.parse(output.stdout)).toMatchObject({
      command: 'createDocuments',
      error: {
        code: 'INVALID_INPUT',
        issues: [{ message: 'select requires returning to be true.', path: 'select' }],
      },
      success: false,
    })
  })

  test('findDocuments --help --json', async ({ cli }) => {
    const output = await cli('findDocuments --help --json')

    expect(JSON.parse(output.stdout)).toMatchObject({
      result: {
        command: {
          name: 'findDocuments',
          inputSchema: {
            properties: {
              showHiddenFields: {},
            },
          },
        },
      },
    })
  })

  test('updateDocument --help --json', async ({ cli }) => {
    const output = await cli('updateDocument --help --json')

    expect(JSON.parse(output.stdout)).toMatchObject({
      result: {
        command: {
          name: 'updateDocument',
          inputSchema: {
            properties: {
              overwriteExistingFiles: {},
              returning: { default: false },
              showHiddenFields: {},
            },
          },
        },
      },
    })
  })

  test(`updateDocument --slug pages --where '{"title":{"equals":"Seeded page"}}' --data '{"title":"not updated"}' --select '{"title":true}' --json`, async ({
    cli,
    payload,
  }) => {
    const output = await cli({
      command: `updateDocument --slug pages --where '{"title":{"equals":"Seeded page"}}' --data '{"title":"not updated"}' --select '{"title":true}' --json`,
      reject: false,
    })
    const seededPages = await payload.count({
      collection: 'pages',
      overrideAccess: true,
      where: { title: { equals: 'Seeded page' } },
    })

    expect(output.exitCode).toBe(1)
    expect(seededPages.totalDocs).toBe(1)
    expect(JSON.parse(output.stdout)).toMatchObject({
      command: 'updateDocument',
      error: {
        code: 'INVALID_INPUT',
        issues: [{ message: 'select requires returning to be true.', path: 'select' }],
      },
      success: false,
    })
  })

  test(
    'countDocuments --slug pages --json',
    async ({ cli }) => {
      const output = await cli('countDocuments --slug pages --json')

      expect(JSON.parse(output.stdout)).toMatchObject({
        command: 'countDocuments',
        result: { totalDocs: 1 },
        success: true,
      })
    },
    CLI_COMMAND_TEST_TIMEOUT,
  )

  test(
    'countDocuments --slug pages --override-access false --json',
    async ({ cli }) => {
      const output = await cli('countDocuments --slug pages --override-access false --json')

      expect(JSON.parse(output.stdout)).toMatchObject({
        command: 'countDocuments',
        result: { totalDocs: 0 },
        success: true,
      })
    },
    CLI_COMMAND_TEST_TIMEOUT,
  )

  test('countDocuments --slug pages --override-access yes', async ({ cli }) => {
    await expect(cli('countDocuments --slug pages --override-access yes')).rejects.toThrow(
      'Expected true or false.',
    )
  })

  test('countDocuments --help', async ({ cli }) => {
    const output = await cli('countDocuments --help')

    expect(`${output.stdout}\n${output.stderr}`).toContain('--override-access <true|false>')
  })

  test('countDocuments --slug pages --where @where.json', async ({ cli }) => {
    await writeFile(whereFile, JSON.stringify({ title: { equals: 'Seeded page' } }))

    const output = await cli(`countDocuments --slug pages --where @${whereFile}`)

    expect(output.stdout).toContain('"totalDocs": 1')
  })

  test(`countDocuments --input '{"slug":"pages","collection":"pages"}' --json`, async ({ cli }) => {
    const output = await cli({
      command: `countDocuments --input '{"slug":"pages","collection":"pages"}' --json`,
      reject: false,
    })
    const response = JSON.parse(output.stdout)

    expect(output.exitCode).toBe(1)
    expect(response).toMatchObject({
      command: 'countDocuments',
      error: {
        code: 'INVALID_INPUT',
        inputSchema: { additionalProperties: false },
      },
      success: false,
    })
  })

  test(
    `createDocuments --slug pages --documents '[{"data":{"title":"one","location":{"longitude":1,"latitude":2}}},{"data":{"title":"two"}}]' --json`,
    async ({ cli, payload }) => {
      const output = await cli(
        'createDocuments --slug pages --documents \'[{"data":{"title":"one","location":{"longitude":1,"latitude":2}}},{"data":{"title":"two"}}]\' --json',
      )
      const pages = await payload.find({
        collection: 'pages',
        overrideAccess: true,
        pagination: false,
        sort: 'title',
        where: { title: { in: ['one', 'two'] } },
      })

      expect(pages.docs).toHaveLength(2)
      expect(pages.docs).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ location: [1, 2], title: 'one' }),
          expect.objectContaining({ title: 'two' }),
        ]),
      )

      expect(JSON.parse(output.stdout)).toMatchObject({
        command: 'createDocuments',
        result: {
          docs: [
            { id: expect.anything(), index: 0 },
            { id: expect.anything(), index: 1 },
          ],
          errors: [],
        },
        success: true,
      })
    },
    CLI_COMMAND_TEST_TIMEOUT,
  )

  test('createDocuments --slug pages --documents @documents.json --json', async ({
    cli,
    payload,
  }) => {
    await writeFile(
      documentsFile,
      JSON.stringify([{ data: { title: 'file one' } }, { data: { title: 'file two' } }]),
    )

    const output = await cli(`createDocuments --slug pages --documents @${documentsFile} --json`)
    const pages = await payload.find({
      collection: 'pages',
      overrideAccess: true,
      pagination: false,
      where: { title: { in: ['file one', 'file two'] } },
    })

    expect(pages.docs).toHaveLength(2)
    expect(JSON.parse(output.stdout)).toMatchObject({
      command: 'createDocuments',
      result: {
        docs: [
          { id: expect.anything(), index: 0 },
          { id: expect.anything(), index: 1 },
        ],
        errors: [],
      },
      success: true,
    })
  })

  test('createDocuments --input @input.json --returning --json', async ({ cli, payload }) => {
    await writeFile(
      inputFile,
      JSON.stringify({
        slug: 'pages',
        documents: [{ data: { title: 'Merged input' } }],
        returning: false,
      }),
    )

    const output = await cli(`createDocuments --input @${inputFile} --returning --json`)
    const response = JSON.parse(output.stdout)
    const pages = await payload.find({
      collection: 'pages',
      overrideAccess: true,
      where: { title: { equals: 'Merged input' } },
    })

    expect(pages.docs).toHaveLength(1)
    expect(response).toMatchObject({
      command: 'createDocuments',
      result: {
        docs: [{ doc: expect.objectContaining({ title: 'Merged input' }), index: 0 }],
        errors: [],
      },
      success: true,
    })
  })

  test('createDocuments --slug media --documents <external-url-json> --json', async ({
    cli,
    payload,
  }) => {
    const image = await readFile(uploadFile)
    const server = await startTestFileServer({ contentType: 'image/png', data: image })
    uploadServers.push(server)

    const documents = JSON.stringify([
      {
        data: { title: 'External URL upload' },
        file: {
          source: 'externalURL',
          url: `${server.url}/image.png`,
        },
      },
    ])
    const output = await cli(`createDocuments --slug media --documents '${documents}' --json`)
    const response = JSON.parse(output.stdout)
    const createdMedia = await payload.findByID({
      id: response.result.docs[0].id,
      collection: 'media',
      overrideAccess: true,
    })

    expect(response).toMatchObject({
      command: 'createDocuments',
      result: { docs: [{ id: expect.anything(), index: 0 }], errors: [] },
      success: true,
    })
    expect(createdMedia).toMatchObject({
      filename: 'image.png',
      filesize: image.length,
      mimeType: 'image/png',
      title: 'External URL upload',
    })
  })

  test(`createDocuments --slug pages --documents '[{"data":{}}]' --draft --returning --json`, async ({
    cli,
  }) => {
    const output = await cli({
      command: `createDocuments --slug pages --documents '[{"data":{}}]' --draft --returning --json`,
      reject: false,
    })
    const response = JSON.parse(output.stdout)

    expect(output.exitCode).toBe(0)
    expect(response).toMatchObject({
      command: 'createDocuments',
      result: {
        docs: [{ doc: { _status: 'draft' }, index: 0 }],
        errors: [],
      },
      success: true,
    })
  })

  test(`createDocuments --slug pages --documents '[{"data":{"title":"created"}},{"data":{"title":null}}]' --json`, async ({
    cli,
    payload,
  }) => {
    const output = await cli({
      command: `createDocuments --slug pages --documents '[{"data":{"title":"created"}},{"data":{"title":null}}]' --json`,
      reject: false,
    })
    const response = JSON.parse(output.stdout)
    const created = await payload.find({
      collection: 'pages',
      overrideAccess: true,
      where: { title: { equals: 'created' } },
    })

    expect(output.exitCode).toBe(1)
    expect(created.docs).toHaveLength(1)

    expect(response).toMatchObject({
      command: 'createDocuments',
      exitCode: 1,
      result: {
        slug: 'pages',
        docs: [{ id: expect.anything(), index: 0 }],
        errors: [
          {
            index: 1,
            issues: [expect.objectContaining({ path: 'data.title' })],
          },
        ],
        schema: {
          properties: { title: expect.objectContaining({ type: 'string' }) },
          required: expect.arrayContaining(['title']),
        },
      },
      success: false,
    })
  })

  test(`updateDocument --slug pages --where '{"title":{"equals":"Seeded page"}}' --data '{"title":null}' --json`, async ({
    cli,
    payload,
  }) => {
    const output = await cli({
      command: `updateDocument --slug pages --where '{"title":{"equals":"Seeded page"}}' --data '{"title":null}' --json`,
      reject: false,
    })
    const response = JSON.parse(output.stdout)
    const pages = await payload.find({
      collection: 'pages',
      overrideAccess: true,
      where: { title: { equals: 'Seeded page' } },
    })

    expect(output.exitCode).toBe(1)
    expect(pages.docs).toHaveLength(1)
    expect(response).toMatchObject({
      command: 'updateDocument',
      exitCode: 1,
      result: {
        slug: 'pages',
        errors: [expect.objectContaining({ message: expect.any(String) })],
        schema: {
          properties: { title: expect.objectContaining({ type: 'string' }) },
          required: expect.arrayContaining(['title']),
        },
      },
      success: false,
    })
  })

  test(`updateDocument --slug pages --id <page-id> --data '{"metadata":{"title":"Updated"}}' --json`, async ({
    cli,
    payload,
  }) => {
    const page = await payload.create({
      collection: 'pages',
      data: {
        metadata: {
          description: 'Keep this description',
          title: 'Original',
        },
        requireMetadata: true,
        title: 'Nested update',
      },
      overrideAccess: true,
    })
    const output = await cli({
      command: `updateDocument --slug pages --id ${page.id} --data '{"metadata":{"title":"Updated"}}' --returning --json`,
      reject: false,
    })
    const updatedPage = await payload.findByID({
      id: page.id,
      collection: 'pages',
      overrideAccess: true,
    })

    expect(output.exitCode).toBe(0)
    expect(updatedPage.metadata).toEqual({
      description: 'Keep this description',
      title: 'Updated',
    })
  })

  test.options(
    `updateDocument --slug pages --id <page-id> --data '{"title":"Updated"}' --override-access false --json`,
    { db: 'drizzle' },
    async ({ cli, payload }) => {
      const page = await payload.create({
        collection: 'pages',
        data: { title: 'Numeric ID' },
        overrideAccess: true,
      })
      const output = await cli(
        `updateDocument --slug pages --id ${page.id} --data '{"title":"Updated"}' --override-access false --json`,
      )
      const updatedPage = await payload.findByID({
        id: page.id,
        collection: 'pages',
        overrideAccess: true,
      })

      expect(output.exitCode).toBe(0)
      expect(updatedPage.title).toBe('Updated')
    },
  )

  test(`updateDocument --slug custom-ids --id 1e5 --data '{"title":"Updated"}' --json`, async ({
    cli,
    payload,
  }) => {
    await payload.create({
      collection: 'custom-ids',
      data: { id: '1e5', title: 'Target' },
      overrideAccess: true,
    })
    await payload.create({
      collection: 'custom-ids',
      data: { id: '100000', title: 'Other' },
      overrideAccess: true,
    })

    const output = await cli(
      `updateDocument --slug custom-ids --id 1e5 --data '{"title":"Updated"}' --json`,
    )
    const target = await payload.findByID({
      id: '1e5',
      collection: 'custom-ids',
      overrideAccess: true,
    })
    const other = await payload.findByID({
      id: '100000',
      collection: 'custom-ids',
      overrideAccess: true,
    })

    expect(output.exitCode).toBe(0)
    expect(target.title).toBe('Updated')
    expect(other.title).toBe('Other')
  })

  test(`updateDocument --input '{"slug":"custom-ids","id":123,"data":{"title":"Updated"},"overrideAccess":false}' --json`, async ({
    cli,
    payload,
  }) => {
    await payload.create({
      collection: 'custom-ids',
      data: { id: '123', title: 'Target' },
      overrideAccess: true,
    })

    const output = await cli(
      `updateDocument --input '{"slug":"custom-ids","id":123,"data":{"title":"Updated"},"overrideAccess":false}' --json`,
    )
    const target = await payload.findByID({
      id: '123',
      collection: 'custom-ids',
      overrideAccess: true,
    })

    expect(output.exitCode).toBe(0)
    expect(target.title).toBe('Updated')
  })

  test('deleteDocuments --slug custom-ids --id 12345678901234567890 --json', async ({
    cli,
    payload,
  }) => {
    await payload.create({
      collection: 'custom-ids',
      data: { id: '12345678901234567890', title: 'Target' },
      overrideAccess: true,
    })
    await payload.create({
      collection: 'custom-ids',
      data: { id: '12345678901234567000', title: 'Rounded ID' },
      overrideAccess: true,
    })

    const output = await cli('deleteDocuments --slug custom-ids --id 12345678901234567890 --json')
    const target = await payload.findByID({
      id: '12345678901234567890',
      collection: 'custom-ids',
      disableErrors: true,
      overrideAccess: true,
    })
    const roundedIDDocument = await payload.findByID({
      id: '12345678901234567000',
      collection: 'custom-ids',
      overrideAccess: true,
    })

    expect(output.exitCode).toBe(0)
    expect(target).toBeNull()
    expect(roundedIDDocument.title).toBe('Rounded ID')
  })

  test(`duplicateDocument --slug pages --id <seeded-page-id> --data '{"title":null}' --json`, async ({
    cli,
    payload,
  }) => {
    const seededPage = await payload.find({
      collection: 'pages',
      limit: 1,
      overrideAccess: true,
      where: { title: { equals: 'Seeded page' } },
    })
    const output = await cli({
      command: `duplicateDocument --slug pages --id ${seededPage.docs[0]!.id} --data '{"title":null}' --json`,
      reject: false,
    })
    const response = JSON.parse(output.stdout)
    const pages = await payload.count({ collection: 'pages', overrideAccess: true })

    expect(output.exitCode).toBe(1)
    expect(pages.totalDocs).toBe(1)
    expect(response).toMatchObject({
      command: 'duplicateDocument',
      exitCode: 1,
      result: {
        slug: 'pages',
        errors: [expect.objectContaining({ path: 'data.title' })],
        schema: {
          properties: { title: expect.objectContaining({ type: 'string' }) },
          required: expect.arrayContaining(['title']),
        },
      },
      success: false,
    })
  })

  test(`updateGlobal --slug settings --data '{"title":null}' --json`, async ({ cli, payload }) => {
    const output = await cli({
      command: `updateGlobal --slug settings --data '{"title":null}' --json`,
      reject: false,
    })
    const response = JSON.parse(output.stdout)
    const settings = await payload.findGlobal({ slug: 'settings', overrideAccess: true })

    expect(output.exitCode).toBe(1)
    expect(settings.title).toBe('Seeded settings')
    expect(response).toMatchObject({
      command: 'updateGlobal',
      exitCode: 1,
      result: {
        slug: 'settings',
        errors: [expect.objectContaining({ path: 'data.title' })],
        schema: {
          properties: { title: expect.objectContaining({ type: 'string' }) },
          required: expect.arrayContaining(['title']),
        },
      },
      success: false,
    })
  })

  test(
    `updateDocument --slug pages --where '{"title":{"equals":"Seeded page"}}' --data '{"title":"Updated page"}' --json`,
    async ({ cli, payload }) => {
      const output = await cli(
        'updateDocument --slug pages --where \'{"title":{"equals":"Seeded page"}}\' --data \'{"title":"Updated page"}\' --json',
      )
      const updated = await payload.find({
        collection: 'pages',
        overrideAccess: true,
        where: { title: { equals: 'Updated page' } },
      })

      expect(updated.docs).toHaveLength(1)

      expect(JSON.parse(output.stdout)).toMatchObject({
        command: 'updateDocument',
        result: { docs: [{ id: expect.anything() }], errors: [] },
        success: true,
      })
    },
    CLI_COMMAND_TEST_TIMEOUT,
  )

  test(
    'updateDocument refuses a page locked by another user unless --override-lock is passed',
    async ({ cli, payload }) => {
      const {
        docs: [page],
      } = await payload.find({
        collection: 'pages',
        overrideAccess: true,
        where: { title: { equals: 'Seeded page' } },
      })
      const lockHolder = await payload.create({
        collection: 'users',
        data: { email: 'lock-holder@payloadcms.com', password: 'test' },
        overrideAccess: true,
      })
      // Another user has the page open in the Admin Panel
      await payload.create({
        collection: 'payload-locked-documents',
        data: {
          document: { relationTo: 'pages', value: page!.id },
          user: { relationTo: 'users', value: lockHolder.id },
        },
        overrideAccess: true,
      })

      const lockedOutput = await cli({
        command: `updateDocument --slug pages --id ${page!.id} --data '{"title":"Updated through lock"}' --json`,
        reject: false,
      })
      expect(lockedOutput.exitCode).toBe(1)
      expect(JSON.parse(lockedOutput.stdout).error.message).toContain('currently locked')

      await cli(
        `updateDocument --slug pages --id ${page!.id} --data '{"title":"Updated through lock"}' --override-lock --json`,
      )
      const updatedPage = await payload.findByID({
        id: page!.id,
        collection: 'pages',
        overrideAccess: true,
      })
      expect(updatedPage.title).toBe('Updated through lock')
    },
    CLI_COMMAND_TEST_TIMEOUT,
  )

  test(
    'deleteDocuments refuses a page locked by another user unless --override-lock is passed',
    async ({ cli, payload }) => {
      const {
        docs: [page],
      } = await payload.find({
        collection: 'pages',
        overrideAccess: true,
        where: { title: { equals: 'Seeded page' } },
      })
      const lockHolder = await payload.create({
        collection: 'users',
        data: { email: 'lock-holder@payloadcms.com', password: 'test' },
        overrideAccess: true,
      })
      // Another user has the page open in the Admin Panel
      await payload.create({
        collection: 'payload-locked-documents',
        data: {
          document: { relationTo: 'pages', value: page!.id },
          user: { relationTo: 'users', value: lockHolder.id },
        },
        overrideAccess: true,
      })

      const lockedOutput = await cli({
        command: `deleteDocuments --slug pages --id ${page!.id} --json`,
        reject: false,
      })
      expect(lockedOutput.exitCode).toBe(1)
      expect(JSON.parse(lockedOutput.stdout).error.message).toContain('currently locked')

      await cli(`deleteDocuments --slug pages --id ${page!.id} --override-lock --json`)
      const { totalDocs } = await payload.count({
        collection: 'pages',
        overrideAccess: true,
        where: { id: { equals: page!.id } },
      })
      expect(totalDocs).toBe(0)
    },
    CLI_COMMAND_TEST_TIMEOUT,
  )

  test(`updateDocument --slug media --id <seeded-media-id> --data '{"title":"Updated media"}' --file ${uploadFile}`, async ({
    cli,
    payload,
  }) => {
    const seededMedia = await payload.find({
      collection: 'media',
      limit: 1,
      overrideAccess: true,
      where: { title: { equals: 'Seeded media' } },
    })
    const output = await cli(
      `updateDocument --slug media --id ${seededMedia.docs[0]!.id} --data '{"title":"Updated media"}' --file ${uploadFile} --returning`,
    )
    const updatedMedia = await payload.findByID({
      id: seededMedia.docs[0]!.id,
      collection: 'media',
      overrideAccess: true,
    })

    expect(output.stdout).toContain('"title": "Updated media"')
    expect(updatedMedia).toMatchObject({ filename: 'image.png', title: 'Updated media' })
  })

  test(`updateDocument --slug media --id <seeded-media-id> --data '{"title":"External media"}' --file <external-url-json>`, async ({
    cli,
    payload,
  }) => {
    const image = await readFile(uploadFile)
    const server = await startTestFileServer({ contentType: 'image/png', data: image })
    uploadServers.push(server)

    const seededMedia = await payload.find({
      collection: 'media',
      limit: 1,
      overrideAccess: true,
      where: { title: { equals: 'Seeded media' } },
    })
    const file = JSON.stringify({
      name: 'external-update.png',
      source: 'externalURL',
      url: `${server.url}/image.png`,
    })

    await cli(
      `updateDocument --slug media --id ${seededMedia.docs[0]!.id} --data '{"title":"External media"}' --file '${file}'`,
    )

    const updatedMedia = await payload.findByID({
      id: seededMedia.docs[0]!.id,
      collection: 'media',
      overrideAccess: true,
    })

    expect(updatedMedia).toMatchObject({
      filename: 'external-update.png',
      filesize: image.length,
      mimeType: 'image/png',
      title: 'External media',
    })
  })

  test('deleteDocuments --slug pages --json', async ({ cli }) => {
    const output = await cli({ command: 'deleteDocuments --slug pages --json', reject: false })

    expect(output.exitCode).toBe(1)
    expect(JSON.parse(output.stdout)).toMatchObject({
      command: 'deleteDocuments',
      error: { code: 'INVALID_INPUT' },
      success: false,
    })
  })

  test('findDocuments --slug pages --draft --trash --no-pagination --json', async ({ cli }) => {
    const output = await cli('findDocuments --slug pages --draft --trash --no-pagination --json')

    expect(JSON.parse(output.stdout)).toMatchObject({
      command: 'findDocuments',
      result: { docs: [expect.objectContaining({ title: 'Seeded page' })] },
      success: true,
    })
  })

  test('countDocuments --slug pages --unknown', async ({ cli }) => {
    await expect(cli('countDocuments --slug pages --unknown')).rejects.toThrow(
      "unknown option '--unknown'",
    )
  })

  test(
    'jobs:handle-schedules --all-queues --json',
    async ({ cli, payload }) => {
      const jobsBefore = (await payload.find({
        collection: 'payload-jobs',
        limit: 100,
        overrideAccess: true,
      } as never)) as { docs: unknown[] }

      expect(jobsBefore.docs).toHaveLength(0)

      const output = await cli('jobs:handle-schedules --all-queues --json')
      const jobsAfter = (await payload.find({
        collection: 'payload-jobs',
        limit: 100,
        overrideAccess: true,
      } as never)) as {
        docs: Array<{ meta?: { scheduled?: boolean }; taskSlug?: string }>
      }

      expect(jobsAfter.docs).toEqual([
        expect.objectContaining({
          meta: expect.objectContaining({ scheduled: true }),
          taskSlug: 'noop',
        }),
      ])

      expect(JSON.parse(output.stdout)).toMatchObject({
        command: 'jobs:handle-schedules',
        success: true,
      })
    },
    CLI_COMMAND_TEST_TIMEOUT,
  )

  test('jobs:handle-schedules --help', async ({ cli, payload }) => {
    const jobsBefore = (await payload.find({
      collection: 'payload-jobs',
      limit: 100,
      overrideAccess: true,
    } as never)) as { docs: unknown[] }

    expect(jobsBefore.docs).toHaveLength(0)

    const output = await cli('jobs:handle-schedules --help')
    const jobsAfter = (await payload.find({
      collection: 'payload-jobs',
      limit: 100,
      overrideAccess: true,
    } as never)) as { docs: unknown[] }

    expect(`${output.stdout}\n${output.stderr}`).toContain('Usage: payload jobs:handle-schedules')
    expect(jobsAfter.docs).toHaveLength(0)
  })

  test.options(
    'jobs:run --all-queues --limit 1 --json',
    { db: 'mongo' },
    async ({ cli, payload }) => {
      await payload.jobs.queue({ input: {}, overrideAccess: true, task: 'noop' } as never)
      const jobsBefore = (await payload.find({
        collection: 'payload-jobs',
        limit: 100,
        overrideAccess: true,
      } as never)) as { docs: unknown[] }
      const pagesBefore = (await payload.find({
        collection: 'pages',
        limit: 100,
        overrideAccess: true,
      } as never)) as {
        docs: Array<{ title: string }>
      }

      expect(jobsBefore.docs).toHaveLength(1)
      expect(pagesBefore.docs.map(({ title }) => title)).not.toContain('CLI job ran')

      const output = await cli('jobs:run --all-queues --limit 1 --json')
      const pagesAfter = (await payload.find({
        collection: 'pages',
        limit: 100,
        overrideAccess: true,
      } as never)) as {
        docs: Array<{ title: string }>
      }

      expect(pagesAfter.docs.map(({ title }) => title)).toContain('CLI job ran')

      expect(JSON.parse(output.stdout)).toMatchObject({
        command: 'jobs:run',
        success: true,
      })
    },
    CLI_COMMAND_TEST_TIMEOUT,
  )

  test.options('jobs:run --help', { db: 'mongo' }, async ({ cli, payload }) => {
    await payload.jobs.queue({ input: {}, overrideAccess: true, task: 'noop' } as never)
    const pagesBefore = (await payload.find({
      collection: 'pages',
      limit: 100,
      overrideAccess: true,
    } as never)) as {
      docs: Array<{ title: string }>
    }

    expect(pagesBefore.docs.map(({ title }) => title)).not.toContain('CLI job ran')

    const output = await cli('jobs:run --help')
    const pagesAfter = (await payload.find({
      collection: 'pages',
      limit: 100,
      overrideAccess: true,
    } as never)) as {
      docs: Array<{ title: string }>
    }

    expect(`${output.stdout}\n${output.stderr}`).toContain('Usage: payload jobs:run')
    expect(pagesAfter.docs.map(({ title }) => title)).not.toContain('CLI job ran')
  })

  test.options('migrate --json', { db: 'mongo' }, async ({ cli, payload }) => {
    await cli('migrate:create pending --force-accept-warning --json')
    const migrationName = (await readdir(migrationsDirectory))
      .find((file) => file.endsWith('_pending.ts'))!
      .replace('.ts', '')
    const migrationsBefore = await payload.find({
      collection: 'payload-migrations',
      limit: 100,
      overrideAccess: true,
    })

    expect(migrationsBefore.docs.find(({ name }) => name === migrationName)).toBeUndefined()

    const output = await cli('migrate --json')
    const migrationsAfter = await payload.find({
      collection: 'payload-migrations',
      limit: 100,
      overrideAccess: true,
    })

    expect(migrationsAfter.docs.find(({ name }) => name === migrationName)).toMatchObject({
      batch: 1,
    })

    expect(JSON.parse(output.stdout)).toMatchObject({
      command: 'migrate',
      result: {
        migrated: [migrationName],
        rolledBack: [],
      },
      success: true,
    })
  })

  test.options('migrate --help', { db: 'mongo' }, async ({ cli, payload }) => {
    await cli('migrate:create pending --force-accept-warning --json')
    const migrationName = (await readdir(migrationsDirectory))
      .find((file) => file.endsWith('_pending.ts'))!
      .replace('.ts', '')
    const migrationsBefore = await payload.find({
      collection: 'payload-migrations',
      limit: 100,
      overrideAccess: true,
    })

    expect(migrationsBefore.docs.find(({ name }) => name === migrationName)).toBeUndefined()

    const output = await cli('migrate --help')
    const migrationsAfter = await payload.find({
      collection: 'payload-migrations',
      limit: 100,
      overrideAccess: true,
    })

    expect(`${output.stdout}\n${output.stderr}`).toContain('Usage: payload migrate')
    expect(migrationsAfter.docs.find(({ name }) => name === migrationName)).toBeUndefined()
  })

  test(
    'migrate:create cli-test --force-accept-warning --json',
    async ({ cli }) => {
      await expect(access(migrationsDirectory)).rejects.toThrow()

      const output = await cli('migrate:create cli-test --force-accept-warning --json')
      const migrationFile = (await readdir(migrationsDirectory)).find((file) =>
        /_cli[-_]test\.ts$/.test(file),
      )

      expect(migrationFile).toBeDefined()
      await expect(
        readFile(path.resolve(migrationsDirectory, 'index.ts'), 'utf8'),
      ).resolves.toContain(migrationFile!.replace('.ts', ''))

      expect(JSON.parse(output.stdout)).toMatchObject({
        command: 'migrate:create',
        result: {
          created: true,
          path: expect.stringContaining(migrationFile!),
        },
        success: true,
      })
    },
    CLI_COMMAND_TEST_TIMEOUT,
  )

  test('migrate:create --help', async ({ cli }) => {
    await expect(access(migrationsDirectory)).rejects.toThrow()

    const output = await cli('migrate:create --help')

    expect(`${output.stdout}\n${output.stderr}`).toContain('Usage: payload migrate:create')
    await expect(access(migrationsDirectory)).rejects.toThrow()
  })

  test.options('migrate:down --json', { db: 'mongo' }, async ({ cli, payload }) => {
    await cli('migrate:create down --force-accept-warning --json')
    const migrationName = (await readdir(migrationsDirectory))
      .find((file) => file.endsWith('_down.ts'))!
      .replace('.ts', '')
    await cli('migrate --json')
    const migrationsBefore = await payload.find({
      collection: 'payload-migrations',
      limit: 100,
      overrideAccess: true,
    })

    expect(migrationsBefore.docs.find(({ name }) => name === migrationName)).toBeDefined()

    const output = await cli('migrate:down --json')
    const migrationsAfter = await payload.find({
      collection: 'payload-migrations',
      limit: 100,
      overrideAccess: true,
    })

    expect(migrationsAfter.docs.find(({ name }) => name === migrationName)).toBeUndefined()

    expect(JSON.parse(output.stdout)).toMatchObject({
      command: 'migrate:down',
      result: {
        migrated: [],
        rolledBack: [migrationName],
      },
      success: true,
    })
  })

  test.options('migrate:down --help', { db: 'mongo' }, async ({ cli, payload }) => {
    await cli('migrate:create down --force-accept-warning --json')
    const migrationName = (await readdir(migrationsDirectory))
      .find((file) => file.endsWith('_down.ts'))!
      .replace('.ts', '')
    await cli('migrate --json')

    const output = await cli('migrate:down --help')
    const migrationsAfter = await payload.find({
      collection: 'payload-migrations',
      limit: 100,
      overrideAccess: true,
    })

    expect(`${output.stdout}\n${output.stderr}`).toContain('Usage: payload migrate:down')
    expect(migrationsAfter.docs.find(({ name }) => name === migrationName)).toBeDefined()
  })

  test.options(
    'migrate:fresh --force-accept-warning --json',
    { db: 'mongo' },
    async ({ cli, payload }) => {
      await cli('migrate:create fresh --force-accept-warning --json')
      const migrationName = (await readdir(migrationsDirectory))
        .find((file) => file.endsWith('_fresh.ts'))!
        .replace('.ts', '')
      const migrationsBefore = await payload.find({
        collection: 'payload-migrations',
        limit: 100,
        overrideAccess: true,
      })

      expect(migrationsBefore.docs.find(({ name }) => name === migrationName)).toBeUndefined()

      const output = await cli('migrate:fresh --force-accept-warning --json')
      const migrationsAfter = await payload.find({
        collection: 'payload-migrations',
        limit: 100,
        overrideAccess: true,
      })

      expect(migrationsAfter.docs.find(({ name }) => name === migrationName)).toMatchObject({
        batch: 1,
      })

      expect(JSON.parse(output.stdout)).toMatchObject({
        command: 'migrate:fresh',
        result: {
          migrated: [migrationName],
          rolledBack: [],
        },
        success: true,
      })
    },
    CLI_COMMAND_TEST_TIMEOUT,
  )

  test.options('migrate:fresh --help', { db: 'mongo' }, async ({ cli, payload }) => {
    await cli('migrate:create fresh --force-accept-warning --json')
    const migrationName = (await readdir(migrationsDirectory))
      .find((file) => file.endsWith('_fresh.ts'))!
      .replace('.ts', '')
    const migrationsBefore = await payload.find({
      collection: 'payload-migrations',
      limit: 100,
      overrideAccess: true,
    })

    expect(migrationsBefore.docs.find(({ name }) => name === migrationName)).toBeUndefined()

    const output = await cli('migrate:fresh --help')
    const migrationsAfter = await payload.find({
      collection: 'payload-migrations',
      limit: 100,
      overrideAccess: true,
    })

    expect(`${output.stdout}\n${output.stderr}`).toContain('Usage: payload migrate:fresh')
    expect(migrationsAfter.docs.find(({ name }) => name === migrationName)).toBeUndefined()
  })

  test.options('migrate:refresh --json', { db: 'mongo' }, async ({ cli, payload }) => {
    await cli('migrate:create refresh --force-accept-warning --json')
    const migrationName = (await readdir(migrationsDirectory))
      .find((file) => file.endsWith('_refresh.ts'))!
      .replace('.ts', '')
    await cli('migrate --json')
    const migrationsBefore = await payload.find({
      collection: 'payload-migrations',
      limit: 100,
      overrideAccess: true,
    })
    const migrationBefore = migrationsBefore.docs.find(({ name }) => name === migrationName)

    expect(migrationBefore).toBeDefined()

    const output = await cli('migrate:refresh --json')
    const migrationsAfter = await payload.find({
      collection: 'payload-migrations',
      limit: 100,
      overrideAccess: true,
    })
    const migrationAfter = migrationsAfter.docs.find(({ name }) => name === migrationName)

    expect(migrationAfter).toBeDefined()
    expect(migrationAfter?.id).not.toBe(migrationBefore?.id)

    expect(JSON.parse(output.stdout)).toMatchObject({
      command: 'migrate:refresh',
      result: {
        migrated: [migrationName],
        rolledBack: [migrationName],
      },
      success: true,
    })
  })

  test.options('migrate:refresh --help', { db: 'mongo' }, async ({ cli, payload }) => {
    await cli('migrate:create refresh --force-accept-warning --json')
    const migrationName = (await readdir(migrationsDirectory))
      .find((file) => file.endsWith('_refresh.ts'))!
      .replace('.ts', '')
    await cli('migrate --json')
    const migrationsBefore = await payload.find({
      collection: 'payload-migrations',
      limit: 100,
      overrideAccess: true,
    })
    const migrationBefore = migrationsBefore.docs.find(({ name }) => name === migrationName)

    const output = await cli('migrate:refresh --help')
    const migrationsAfter = await payload.find({
      collection: 'payload-migrations',
      limit: 100,
      overrideAccess: true,
    })

    expect(`${output.stdout}\n${output.stderr}`).toContain('Usage: payload migrate:refresh')
    expect(migrationsAfter.docs.find(({ name }) => name === migrationName)?.id).toBe(
      migrationBefore?.id,
    )
  })

  test.options('migrate:reset --json', { db: 'mongo' }, async ({ cli, payload }) => {
    await cli('migrate:create reset --force-accept-warning --json')
    const migrationName = (await readdir(migrationsDirectory))
      .find((file) => file.endsWith('_reset.ts'))!
      .replace('.ts', '')
    await cli('migrate --json')
    const migrationsBefore = await payload.find({
      collection: 'payload-migrations',
      limit: 100,
      overrideAccess: true,
    })

    expect(migrationsBefore.docs.find(({ name }) => name === migrationName)).toBeDefined()

    const output = await cli('migrate:reset --json')
    const migrationsAfter = await payload.find({
      collection: 'payload-migrations',
      limit: 100,
      overrideAccess: true,
    })

    expect(migrationsAfter.docs).toHaveLength(0)

    expect(JSON.parse(output.stdout)).toMatchObject({
      command: 'migrate:reset',
      result: {
        migrated: [],
        rolledBack: [migrationName],
      },
      success: true,
    })
  })

  test.options('migrate:reset --help', { db: 'mongo' }, async ({ cli, payload }) => {
    await cli('migrate:create reset --force-accept-warning --json')
    const migrationName = (await readdir(migrationsDirectory))
      .find((file) => file.endsWith('_reset.ts'))!
      .replace('.ts', '')
    await cli('migrate --json')

    const output = await cli('migrate:reset --help')
    const migrationsAfter = await payload.find({
      collection: 'payload-migrations',
      limit: 100,
      overrideAccess: true,
    })

    expect(`${output.stdout}\n${output.stderr}`).toContain('Usage: payload migrate:reset')
    expect(migrationsAfter.docs.find(({ name }) => name === migrationName)).toBeDefined()
  })

  test('migrate:status --json', async ({ cli, payload }) => {
    await cli('migrate:create status --force-accept-warning --json')
    const migrationName = (await readdir(migrationsDirectory))
      .find((file) => file.endsWith('_status.ts'))!
      .replace('.ts', '')
    const migrationsBefore = await payload.find({
      collection: 'payload-migrations',
      limit: 100,
      overrideAccess: true,
    })

    expect(migrationsBefore.docs.find(({ name }) => name === migrationName)).toBeUndefined()

    const output = await cli('migrate:status --json')

    expect(`${output.stdout}\n${output.stderr}`).toContain(migrationName)
    expect(`${output.stdout}\n${output.stderr}`).toContain('No')

    expect(JSON.parse(output.stdout)).toMatchObject({
      command: 'migrate:status',
      result: [
        {
          name: migrationName,
          ran: false,
        },
      ],
      success: true,
    })
  })

  test('migrate:status --help', async ({ cli, payload }) => {
    await cli('migrate:create status --force-accept-warning --json')
    const migrationName = (await readdir(migrationsDirectory))
      .find((file) => file.endsWith('_status.ts'))!
      .replace('.ts', '')

    const output = await cli('migrate:status --help')
    const migrationsAfter = await payload.find({
      collection: 'payload-migrations',
      limit: 100,
      overrideAccess: true,
    })

    expect(`${output.stdout}\n${output.stderr}`).toContain('Usage: payload migrate:status')
    expect(`${output.stdout}\n${output.stderr}`).not.toContain(migrationName)
    expect(migrationsAfter.docs.find(({ name }) => name === migrationName)).toBeUndefined()
  })

  test(
    '--json run ./scripts/example.ts completed',
    async ({ cli }) => {
      await expect(access(scriptOutputFile)).rejects.toThrow()

      const output = await cli('--json run ./scripts/example.ts completed')

      await expect(readFile(scriptOutputFile, 'utf8')).resolves.toBe('completed')

      expect(JSON.parse(output.stdout)).toMatchObject({
        command: 'run',
        success: true,
      })
    },
    CLI_COMMAND_TEST_TIMEOUT,
  )

  test('run --help', async ({ cli }) => {
    await expect(access(scriptOutputFile)).rejects.toThrow()

    const output = await cli('run --help')

    expect(`${output.stdout}\n${output.stderr}`).toContain('Usage: payload run')
    await expect(access(scriptOutputFile)).rejects.toThrow()
  })

  test(
    'hello --name Payload',
    async ({ cli }) => {
      const output = await cli('hello --name Payload')

      expect(output.stdout).toContain('Hello, Payload!')
    },
    CLI_COMMAND_TEST_TIMEOUT,
  )

  test('hello --help', async ({ cli }) => {
    const output = await cli('hello --help')
    const help = `${output.stdout}\n${output.stderr}`.replace(/\s+/g, ' ')

    expect(help).toContain('Usage: payload hello')
    expect(help).toContain('--name <name> (required)')
    expect(help).not.toContain('Hello, Payload!')
  })

  test('fail --json', async ({ cli }) => {
    const output = await cli({ command: 'fail --json', reject: false })

    expect(output.exitCode).toBe(1)
    expect(JSON.parse(output.stdout)).toEqual({
      command: 'fail',
      error: {
        code: 'EXPECTED_FAILURE',
        message: 'Expected CLI failure.',
      },
      success: false,
    })
    expect(output.stderr).toContain('Preparing to fail.')
  })

  test('fail --no-json', async ({ cli }) => {
    process.env.PAYLOAD_CLI_JSON = '1'

    const output = await cli({ command: 'fail --no-json', reject: false })

    expect(output.exitCode).toBe(1)
    expect(output.stdout).toContain('Preparing to fail.')
    expect(output.stdout).not.toContain('"success":false')
    expect(output.stderr).toContain('Expected CLI failure.')
  })
})

async function resetCLIArtifacts(): Promise<void> {
  await rm(generatedDirectory, { force: true, recursive: true })
  await rm(migrationsDirectory, { force: true, recursive: true })
  await rm(schemaFile, { force: true })
  await mkdir(generatedDirectory, { recursive: true })
}

type CLIOutput<TResult = Record<string, unknown>> = {
  command: string
  result: TResult
  success: boolean
}

function restoreCLIEnvironment(): void {
  for (const [name, value] of Object.entries(initialCLIEnvironment)) {
    if (value === undefined) {
      delete process.env[name]
    } else {
      process.env[name] = value
    }
  }
}
