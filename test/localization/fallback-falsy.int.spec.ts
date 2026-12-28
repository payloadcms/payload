import { expect } from 'vitest'

import { test } from '../__helpers/int/vitest.js'
import { defaultLocale, localizedDateFieldsSlug, spanishLocale } from './shared.js'

test.suite('Localization falsy fallback', { config: './config.ts' }, () => {
  test('should fall back to 0 and false from the default locale', async ({ payload }) => {
    const created = await payload.create({
      collection: localizedDateFieldsSlug,
      data: {
        active: false,
        count: 0,
      },
      locale: defaultLocale,
      overrideAccess: true,
    })

    const spanish = await payload.findByID({
      id: created.id,
      collection: localizedDateFieldsSlug,
      fallbackLocale: defaultLocale,
      locale: spanishLocale,
      overrideAccess: true,
    })

    expect(spanish.count).toBe(0)
    expect(spanish.active).toBe(false)
  })
})
