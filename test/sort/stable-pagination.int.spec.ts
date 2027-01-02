import type { Payload } from 'payload'

import path from 'path'
import { fileURLToPath } from 'url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { initPayloadInt } from '../__helpers/shared/initPayloadInt.js'
import { nonUniqueSortSlug } from './collections/NonUniqueSort/index.js'

let payload: Payload

const filename = fileURLToPath(import.meta.url)
const dirname = path.dirname(filename)

describe('Sort stable pagination', () => {
  beforeAll(async () => {
    // @ts-expect-error: initPayloadInt does not have a proper type definition
    ;({ payload } = await initPayloadInt(dirname))
  })

  afterAll(async () => {
    await payload.destroy()
  })

  it('should page through documents that share order and createdAt', async () => {
    const createdAt = '2026-01-01T00:00:00.000Z'
    const titles = Array.from({ length: 100 }, (_, index) => `Shared ${index}`)

    try {
      for (const title of titles) {
        await payload.create({
          collection: nonUniqueSortSlug,
          data: { createdAt, order: 1000, title },
        })
      }

      const found: string[] = []

      for (let page = 1; page <= 10; page++) {
        const { docs } = await payload.find({
          collection: nonUniqueSortSlug,
          limit: 10,
          page,
          sort: 'order',
          where: {
            title: {
              contains: 'Shared ',
            },
          },
        })

        found.push(...docs.map((doc) => doc.title ?? ''))
      }

      expect(found).toHaveLength(100)
      expect(new Set(found).size).toBe(100)
    } finally {
      await payload.delete({
        collection: nonUniqueSortSlug,
        where: {
          title: {
            contains: 'Shared ',
          },
        },
      })
    }
  })

  it('should keep findDistinct order when sorting by createdAt', async () => {
    const titles = Array.from({ length: 10 }, (_, index) => `Distinct ${index}`)

    try {
      for (const [index, title] of titles.entries()) {
        await payload.create({
          collection: nonUniqueSortSlug,
          data: {
            createdAt: new Date(Date.UTC(2020, 0, 1, 0, 0, index)).toISOString(),
            order: 2000,
            title,
          },
        })
      }

      const ascending = await payload.findDistinct({
        collection: nonUniqueSortSlug,
        field: 'title',
        sort: 'createdAt',
        where: {
          title: {
            contains: 'Distinct ',
          },
        },
      })
      const descending = await payload.findDistinct({
        collection: nonUniqueSortSlug,
        field: 'title',
        sort: '-createdAt',
        where: {
          title: {
            contains: 'Distinct ',
          },
        },
      })

      expect(ascending.values.map((value) => value.title)).toEqual(titles)
      expect(descending.values.map((value) => value.title)).toEqual([...titles].reverse())
    } finally {
      await payload.delete({
        collection: nonUniqueSortSlug,
        where: {
          title: {
            contains: 'Distinct ',
          },
        },
      })
    }
  })
})
