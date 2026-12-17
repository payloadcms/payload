import type { Payload } from 'payload'

import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createClientConfig, createLocalReq } from 'payload'
import React from 'react'
import { afterAll, afterEach, assert, beforeAll, describe, expect, vi } from 'vitest'

// eslint-disable-next-line payload/no-relative-monorepo-imports -- Exercise the grouped list query against the real database.
import { handleGroupBy } from '../../../../packages/next/src/views/List/handleGroupBy.js'
import { it } from '../../../__helpers/int/vitest.js'
import { initPayloadInt } from '../../../__helpers/shared/initPayloadInt.js'
import { devUser } from '../../../credentials.js'
import { arrayFieldsSlug } from '../../slugs.js'
import { arrayDoc, nestedSelectDocs } from './shared.js'

const dirname = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')

describe('Array fields', () => {
  const collection = arrayFieldsSlug
  const createdIDs: (number | string)[] = []
  let payload: Payload

  beforeAll(async () => {
    ;({ payload } = await initPayloadInt(dirname))
  })

  afterEach(async () => {
    vi.unstubAllGlobals()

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

  it(
    'should return documents for a page containing only the empty array group',
    { db: 'mongo' },
    async () => {
      const result = await groupArrayDoc({
        data: {
          ...arrayDoc,
          potentiallyEmptyArray: [{ array: [] }, { array: [{ text: 'A' }] }],
        },
        groupBy: 'potentiallyEmptyArray.array.text',
        limit: 1,
      })

      expect(result.data.totalPages).toBe(2)
      expect(result.Table).toHaveLength(1)
    },
  )

  for (const { data, expectedGroups } of [
    { data: nestedSelectDocs.empty, expectedGroups: ['null'] },
    { data: nestedSelectDocs.monday, expectedGroups: ['monday'] },
    { data: nestedSelectDocs.mixed, expectedGroups: ['null', 'monday'] },
  ]) {
    it(
      `should group nested multi-select rows correctly for ${data.title}`,
      { db: 'mongo' },
      async () => {
        const result = await groupArrayDoc({
          data,
          groupBy: 'potentiallyEmptyArray.array.days',
        })

        expect(result.data.totalDocs).toBe(expectedGroups.length)
        expect(result.Table).toMatchObject(
          expectedGroups.map((value) => ({ key: `table-${value}` })),
        )
      },
    )
  }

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

  async function groupArrayDoc({
    data,
    groupBy,
    limit = 10,
  }: {
    data: typeof arrayDoc
    groupBy: string
    limit?: number
  }) {
    vi.stubGlobal('React', React)

    const { user } = await payload.login({
      collection: 'users',
      data: devUser,
      overrideAccess: true,
    })

    assert(user)

    const req = await createLocalReq({ user }, payload)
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

    createdIDs.push(doc.id)

    return handleGroupBy({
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
  }
})
