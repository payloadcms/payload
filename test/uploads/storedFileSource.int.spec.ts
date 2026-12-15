/* eslint vitest/no-standalone-expect: ["error", { "additionalTestBlockFunctions": ["test"] }] -- Tests use the shared fixture wrapper. */
/* oxlint-disable payload/no-relative-monorepo-imports -- These internals have no public export. */
import { writeFile } from 'fs/promises'
import path from 'path'
import { createPayloadRequest } from 'payload'
import { fileURLToPath } from 'url'
import { expect } from 'vitest'

import { getUploadFileEntries } from '../../packages/payload/src/uploads/fileVersioning/storedFiles.js'
import { createStoredFileSource } from '../../packages/payload/src/uploads/storedObjects/createStoredFileSource.js'
import { test } from '../__helpers/int/vitest.js'
import { runStoredFileSourceTests } from '../__helpers/shared/storedFileSourceTests.js'
import { mediaSlug } from './shared.js'

const dirname = path.dirname(fileURLToPath(import.meta.url))

test.suite('Uploads - stored file source', { config: './config.ts' }, () => {
  runStoredFileSourceTests({ collection: mediaSlug })

  test('should fail a read when the local file changed after the source was made', async ({
    payload,
  }) => {
    const doc = await payload.create({
      collection: mediaSlug,
      data: {},
      filePath: path.resolve(dirname, './image.png'),
      overrideAccess: true,
    })
    const req = await createPayloadRequest({ payload })
    const config = payload.collections[mediaSlug].config
    const source = await createStoredFileSource({
      collection: config,
      doc,
      req,
      role: { type: 'original' },
    })
    const [entry] = getUploadFileEntries({
      collection: config,
      doc,
      req,
      roles: [{ type: 'original' }],
    })

    if (entry?.status !== 'stored') {
      throw new Error('Expected a stored original')
    }

    // A later mtime gives the file a new version.
    await new Promise((resolve) => setTimeout(resolve, 20))
    await writeFile(path.resolve(config.upload.staticDir!, entry.key), 'changed')

    await expect(source!.readFileBytes({ numberOfBytes: 4, startByte: 0 })).rejects.toMatchObject({
      name: 'StoredFileChangedError',
      message: 'The stored file changed while it was read.',
      status: 409,
    })
  })
})
