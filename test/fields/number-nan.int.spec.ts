import type { Payload } from 'payload'

import { fileURLToPath } from 'node:url'
import path from 'path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { initPayloadInt } from '../__helpers/shared/initPayloadInt.js'
import { numberFieldsSlug } from './slugs.js'

let payload: Payload

const filename = fileURLToPath(import.meta.url)
const dirname = path.dirname(filename)

describe('Number field validation', () => {
  beforeAll(async () => {
    ;({ payload } = await initPayloadInt(dirname))
  })

  afterAll(async () => {
    await payload.destroy()
  })

  it('should reject a non-numeric value for an optional number field', async () => {
    await expect(
      payload.create({
        collection: numberFieldsSlug,
        data: {
          // @ts-expect-error intentionally passes a non-numeric value to test runtime validation
          number: 'nope',
        },
        overrideAccess: true,
      }),
    ).rejects.toThrow('The following field is invalid: Number')

    const created = await payload.create({
      collection: numberFieldsSlug,
      data: {
        number: 0,
      },
      overrideAccess: true,
    })

    try {
      expect(created.number).toBe(0)
    } finally {
      await payload.delete({
        id: created.id,
        collection: numberFieldsSlug,
        overrideAccess: true,
      })
    }
  })
})
