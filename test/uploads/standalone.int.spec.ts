import type * as FileType from 'file-type'

import execa from 'execa'
import { cp, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { expect, onTestFinished } from 'vitest'

import { test } from '../__helpers/int/vitest.js'

const root = path.resolve(import.meta.dirname, '../..')
const next = fileURLToPath(import.meta.resolve('next/dist/bin/next'))
const image = path.join(import.meta.dirname, 'small.png')

async function buildStandalone({
  withPayload,
}: {
  withPayload: boolean
}): Promise<typeof FileType> {
  const app = await mkdtemp(path.join(import.meta.dirname, 'standalone-'))
  onTestFinished(() => rm(app, { force: true, recursive: true }))
  await cp(path.join(import.meta.dirname, 'standalone'), app, { recursive: true })

  await execa(process.execPath, [next, 'build', path.relative(root, app)], {
    cwd: root,
    env: {
      NEXT_TELEMETRY_DISABLED: '1',
      NODE_ENV: 'production',
      USE_WITH_PAYLOAD: String(withPayload),
    },
  })

  // Isolate the build so Node cannot fall back to the workspace's node_modules.
  const output = await mkdtemp(path.join(tmpdir(), 'payload-standalone-'))
  onTestFinished(() => rm(output, { force: true, recursive: true }))
  await cp(path.join(app, '.next/standalone'), output, { recursive: true, verbatimSymlinks: true })

  // Next preserves paths relative to the tracing root, including pnpm's nested dependencies.
  const entry = path.relative(root, fileURLToPath(import.meta.resolve('file-type')))
  return import(pathToFileURL(path.join(output, entry)).href)
}

test.suite('Standalone upload type detection', {}, () => {
  test('only detects files on disk when withPayload includes the Node tokenizer', async () => {
    const plain = await buildStandalone({ withPayload: false })
    await expect(
      plain.fileTypeFromFile(image),
      'If Next.js can now detect the PNG without withPayload, remove the strtok3 tracing workaround.',
    ).rejects.toMatchObject({
      code: 'ERR_MODULE_NOT_FOUND',
      message: expect.stringMatching(/strtok3[/\\]lib[/\\]index\.js/),
    })

    const wrapped = await buildStandalone({ withPayload: true })
    expect(await wrapped.fileTypeFromFile(image)).toMatchObject({ mime: 'image/png' })
  }, 180_000)
})
