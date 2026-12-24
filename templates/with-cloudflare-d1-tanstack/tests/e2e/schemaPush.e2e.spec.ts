import { expect, test } from '@playwright/test'
import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const dirname = path.dirname(fileURLToPath(import.meta.url))
const configPath = path.resolve(dirname, '../../src/payload.config.ts')
const typesPath = path.resolve(dirname, '../../src/payload-types.ts')

const slug = 'schema-push-e2e'
const serverURL = 'http://localhost:3000'

/**
 * `pnpm dev` runs the server in workerd, which can't run Drizzle Kit, so
 * `@payloadcms/tanstack-start` pushes the schema from a Node process when the
 * config changes. This adds a collection to the config and waits for its table.
 */
test.describe('Schema push in dev', () => {
  // A config change reloads Payload and re-runs the push, which takes a while on a cold dev server
  test.describe.configure({ timeout: 240_000 })

  let originalConfig: string

  test.beforeAll(async () => {
    originalConfig = await fs.readFile(configPath, 'utf8')
  })

  test.afterAll(async ({ request }) => {
    await fs.writeFile(configPath, originalConfig)

    // Wait for the collection to go away again, so the next test run starts clean
    await expect
      .poll(async () => (await request.get(`${serverURL}/api/${slug}`)).status(), {
        timeout: 120_000,
      })
      .toBe(404)
  })

  test('creates the table for a collection added to the config', async ({ request }) => {
    expect((await request.get(`${serverURL}/api/${slug}`)).status()).toBe(404)

    // Nobody creates documents in it, so removing it again never asks to confirm data loss
    await fs.writeFile(
      configPath,
      originalConfig.replace(
        'collections: [Users, Media],',
        `collections: [Users, Media, { slug: '${slug}', access: { read: () => true }, fields: [{ name: 'title', type: 'text' }] }],`,
      ),
    )

    // 404 until Payload reloads the config, 500 if the table wasn't pushed (reads are public, so
    // the request reaches the database)
    await expect
      .poll(async () => (await request.get(`${serverURL}/api/${slug}`)).status(), {
        timeout: 120_000,
      })
      .toBe(200)

    // Types are generated from Node as well
    await expect
      .poll(async () => (await fs.readFile(typesPath, 'utf8')).includes(`'${slug}'`), {
        timeout: 60_000,
      })
      .toBe(true)
  })
})
