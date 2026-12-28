import type { Payload } from 'payload'

import { createClientConfig, createPayloadRequest } from 'payload'
import { assert, expect } from 'vitest'

// eslint-disable-next-line payload/no-relative-monorepo-imports -- Exercise the grouped list query against the real database.
import { handleGroupBy } from '../../../../packages/ui/src/views/List/handleGroupBy.js'
import { test } from '../../../__helpers/int/vitest.js'
import { devUser } from '../../../credentials.js'
import { arrayFieldsSlug } from '../../slugs.js'
import { arrayDoc, nestedSelectDocs } from './shared.js'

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

  test.options(
    'should return documents for a page containing only the empty array group',
    { db: 'mongo' },
    async ({ payload }) => {
      const { doc, result } = await groupArrayDoc({
        data: {
          ...arrayDoc,
          potentiallyEmptyArray: [{ array: [] }, { array: [{ text: 'A' }] }],
        },
        groupBy: 'potentiallyEmptyArray.array.text',
        limit: 1,
        payload,
      })

      expect(result.data.totalPages).toBe(2)
      expect(result.groupedData).toMatchObject([
        { data: { docs: [{ id: doc.id }] }, value: 'null' },
      ])
    },
  )

  for (const { data, expectedGroups } of [
    { data: nestedSelectDocs.empty, expectedGroups: ['null'] },
    { data: nestedSelectDocs.monday, expectedGroups: ['monday'] },
    { data: nestedSelectDocs.mixed, expectedGroups: ['null', 'monday'] },
  ]) {
    test.options(
      `should group nested multi-select rows correctly for ${data.title}`,
      { db: 'mongo' },
      async ({ payload }) => {
        const { doc, result } = await groupArrayDoc({
          data,
          groupBy: 'potentiallyEmptyArray.array.days',
          payload,
        })

        expect(result.data.totalDocs).toBe(expectedGroups.length)
        expect(result.groupedData).toMatchObject(
          expectedGroups.map((value) => ({ data: { docs: [{ id: doc.id }] }, value })),
        )
      },
    )
  }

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

  async function groupArrayDoc({
    data,
    groupBy,
    limit = 10,
    payload,
  }: {
    data: typeof arrayDoc
    groupBy: string
    limit?: number
    payload: Payload
  }) {
    const { user } = await payload.login({
      collection: 'users',
      data: devUser,
      overrideAccess: true,
    })

    assert(user)

    const req = await createPayloadRequest({ payload, user })
    const clientConfig = createClientConfig({
      config: payload.config,
      i18n: req.i18n,
      importMap: payload.importMap,
      user,
    })
    const doc = await payload.create({
      collection,
      data,
      overrideAccess: true,
    })

    const result = await handleGroupBy({
      clientCollectionConfig: clientConfig.collections.find(({ slug }) => slug === collection)!,
      clientConfig,
      collectionConfig: payload.collections[collection].config,
      collectionSlug: collection,
      columns: [],
      query: { groupBy, limit, page: 1 },
      req,
      user,
      where: { or: [{ id: { equals: doc.id } }] },
    })

    return { doc, result }
  }
})
