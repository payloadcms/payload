import { expect } from 'vitest'

import { test } from '../__helpers/int/vitest.js'
import {
  defaultLocale,
  englishTitle,
  localizedFieldAccessSlug,
  spanishLocale,
  spanishTitle,
} from './shared.js'

test.suite('Localized field access', { config: './config.ts' }, () => {
  test('should not copy any locale of a field denied by read access when duplicating', async ({
    payload,
  }) => {
    const source = await payload.create({
      collection: localizedFieldAccessSlug,
      data: {
        notes: 'english notes',
        title: englishTitle,
      },
      locale: defaultLocale,
      overrideAccess: true,
    })

    await payload.update({
      id: source.id,
      collection: localizedFieldAccessSlug,
      data: {
        notes: 'spanish notes',
        title: spanishTitle,
      },
      locale: spanishLocale,
      overrideAccess: true,
    })

    const duplicate = await payload.duplicate({
      id: source.id,
      collection: localizedFieldAccessSlug,
      locale: defaultLocale,
      overrideAccess: false,
    })

    const allLocales = await payload.findByID({
      id: duplicate.id,
      collection: localizedFieldAccessSlug,
      locale: 'all',
      overrideAccess: true,
    })

    expect.soft(allLocales.title).toStrictEqual({ en: englishTitle, es: spanishTitle })
    expect.soft(allLocales.notes?.en ?? null).toBeNull()
    expect(allLocales.notes?.es ?? null).toBeNull()
  })
})
