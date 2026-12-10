/* eslint vitest/no-standalone-expect: ["error", { "additionalTestBlockFunctions": ["test"] }] -- Tests use the shared fixture wrapper. */
import path from 'path'
import { fileURLToPath } from 'url'
import { expect } from 'vitest'

import { test } from '../__helpers/int/vitest.js'
import { mediaSlug, usersSlug } from './shared.js'

const dirname = path.dirname(fileURLToPath(import.meta.url))
const imagePath = path.resolve(dirname, './image.png')

test.suite('Uploads - _metadata field', { config: './config.ts' }, () => {
  test('should add _metadata to upload collections only', ({ payload }) => {
    const mediaField = payload.collections[mediaSlug].config.flattenedFields.find(
      (field) => field.name === '_metadata',
    )
    const userField = payload.collections[usersSlug].config.flattenedFields.find(
      (field) => field.name === '_metadata',
    )

    expect(mediaField?.type).toBe('json')
    expect(userField).toBeUndefined()
  })

  test('should save a new upload with _metadata set to null', async ({ payload }) => {
    const doc = await payload.create({
      collection: mediaSlug,
      data: {},
      filePath: imagePath,
      overrideAccess: true,
    })
    const found = await payload.findByID({
      id: doc.id,
      collection: mediaSlug,
      overrideAccess: true,
    })

    expect(doc._metadata).toBeNull()
    expect(found._metadata).toBeNull()
  })
})
