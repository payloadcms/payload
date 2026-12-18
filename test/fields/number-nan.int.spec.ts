import { expect } from 'vitest'

import { test } from '../__helpers/int/vitest.js'
import { numberFieldsSlug } from './slugs.js'

test.suite('Number field validation', { config: './config.ts' }, () => {
  test('should reject a non-numeric value for an optional number field', async ({ payload }) => {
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
