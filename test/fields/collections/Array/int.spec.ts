import type { Payload } from 'payload'

import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, afterEach, beforeAll, describe, expect } from 'vitest'

import { it } from '../../../__helpers/int/vitest.js'
import { initPayloadInt } from '../../../__helpers/shared/initPayloadInt.js'
import { arrayFieldsSlug } from '../../slugs.js'
import { arrayDoc } from './shared.js'

const dirname = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')

describe('Array fields', () => {
  const collection = arrayFieldsSlug
  const createdIDs: (number | string)[] = []
  let payload: Payload

  beforeAll(async () => {
    ;({ payload } = await initPayloadInt(dirname))
  })

  afterEach(async () => {
    for (const id of createdIDs) {
      await payload.delete({ id, collection, overrideAccess: true })
    }
    createdIDs.length = 0
  })

  afterAll(async () => {
    await payload.destroy()
  })

  it('should paginate distinct values across array rows', async () => {
    const doc = await payload.create({
      collection,
      data: { ...arrayDoc, items: [{ text: 'A' }, { text: 'C' }, { text: 'C' }, { text: 'B' }] },
      overrideAccess: true,
    })
    createdIDs.push(doc.id)

    const result = await payload.findDistinct({
      collection,
      field: 'items.text',
      limit: 2,
      overrideAccess: true,
      sort: '-items.text',
      where: { id: { equals: doc.id } },
    })

    expect(result.values).toEqual([{ 'items.text': 'C' }, { 'items.text': 'B' }])
    expect(result.totalDocs).toBe(3)
    expect(result.totalPages).toBe(2)
  })

  it('should find distinct values across nested array rows', async () => {
    const doc = await payload.create({
      collection,
      data: {
        ...arrayDoc,
        potentiallyEmptyArray: [
          { array: [] },
          { array: [{ text: 'A' }, { text: 'B' }] },
          { array: [{ text: 'B' }, { text: 'C' }] },
        ],
      },
      overrideAccess: true,
    })
    createdIDs.push(doc.id)

    const field = 'potentiallyEmptyArray.array.text'
    const result = await payload.findDistinct({
      collection,
      field,
      overrideAccess: true,
      where: { id: { equals: doc.id } },
    })

    expect(result.values).toHaveLength(4)
    expect(result.values).toEqual(
      expect.arrayContaining([
        { [field]: null },
        { [field]: 'A' },
        { [field]: 'B' },
        { [field]: 'C' },
      ]),
    )
  })

  it('should find distinct values in a localized array', async () => {
    const doc = await payload.create({
      collection,
      data: {
        ...arrayDoc,
        localized: [{ text: 'B' }, { text: 'D' }, { text: 'A' }, { text: 'C' }],
      },
      locale: 'es',
      overrideAccess: true,
    })
    createdIDs.push(doc.id)

    const result = await payload.findDistinct({
      collection,
      field: 'localized.text',
      locale: 'es',
      overrideAccess: true,
      sort: '-localized.text',
      where: { id: { equals: doc.id } },
    })

    expect(result.values).toEqual([
      { 'localized.text': 'D' },
      { 'localized.text': 'C' },
      { 'localized.text': 'B' },
      { 'localized.text': 'A' },
    ])
  })
})
