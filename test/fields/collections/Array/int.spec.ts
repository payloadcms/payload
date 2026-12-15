import { expect } from 'vitest'

import { test } from '../../../__helpers/int/vitest.js'
import { arrayFieldsSlug } from '../../slugs.js'
import { arrayDoc } from './shared.js'

test.suite('Array fields', { config: '../../config.ts' }, () => {
  const collection = arrayFieldsSlug

  test('should paginate distinct values across array rows', async ({ payload }) => {
    const doc = await payload.create({
      collection,
      data: { ...arrayDoc, items: [{ text: 'A' }, { text: 'C' }, { text: 'C' }, { text: 'B' }] },
      overrideAccess: true,
    })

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

  test('should find distinct values across nested array rows', async ({ payload }) => {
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

  test('should find distinct values in a localized array', async ({ payload }) => {
    const doc = await payload.create({
      collection,
      data: {
        ...arrayDoc,
        localized: [{ text: 'B' }, { text: 'D' }, { text: 'A' }, { text: 'C' }],
      },
      locale: 'es',
      overrideAccess: true,
    })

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
