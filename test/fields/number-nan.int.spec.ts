import { expect } from 'vitest'

import { test } from '../__helpers/int/vitest.js'
import { numberFieldsSlug } from './slugs.js'

test.suite('Number field validation', { config: './config.ts' }, () => {
  test('should reject a non-numeric value for an optional number field', async ({ payload }) => {
    await expect(
      payload.create({
        collection: numberFieldsSlug,
        data: {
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

    expect(created.number).toBe(0)
  })
})
