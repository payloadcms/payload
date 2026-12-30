import type { SanitizedLocalizationConfig } from '../config/types.js'

import { describe, expect, it } from 'vitest'

import { sanitizeLocales } from './addLocalesToRequest.js'

const localization = (fallback: boolean): SanitizedLocalizationConfig =>
  ({
    defaultLocale: 'de',
    fallback,
    localeCodes: ['de', 'en'],
    locales: [
      { code: 'de', label: 'Deutsch' },
      { code: 'en', label: 'English' },
    ],
  }) as SanitizedLocalizationConfig

describe('sanitizeLocales', () => {
  // A REST request without `?locale=` passes `searchParams.get('locale')`, which is `null`.
  it.each([
    { fallback: true, requested: null },
    { fallback: false, requested: null },
    { fallback: true, requested: undefined },
    { fallback: false, requested: undefined },
  ])(
    'uses the default locale when the requested locale is $requested (fallback: $fallback)',
    ({ fallback, requested }) => {
      const { locale } = sanitizeLocales({
        fallbackLocale: undefined as never,
        locale: requested as never,
        localization: localization(fallback),
      })

      expect(locale).toBe('de')
    },
  )

  it.each([true, false])('keeps a valid requested locale (fallback: %s)', (fallback) => {
    const { locale } = sanitizeLocales({
      fallbackLocale: undefined as never,
      locale: 'en',
      localization: localization(fallback),
    })

    expect(locale).toBe('en')
  })

  it('maps "*" to "all"', () => {
    const { locale } = sanitizeLocales({
      fallbackLocale: undefined as never,
      locale: '*',
      localization: localization(false),
    })

    expect(locale).toBe('all')
  })

  it('replaces an unknown locale with the default only when fallback is enabled', () => {
    expect(
      sanitizeLocales({
        fallbackLocale: undefined as never,
        locale: 'fr',
        localization: localization(true),
      }).locale,
    ).toBe('de')

    expect(
      sanitizeLocales({
        fallbackLocale: undefined as never,
        locale: 'fr',
        localization: localization(false),
      }).locale,
    ).toBe('fr')
  })

  it('does not enable a fallback locale when fallback is disabled', () => {
    const { fallbackLocale } = sanitizeLocales({
      fallbackLocale: undefined as never,
      locale: undefined as never,
      localization: localization(false),
    })

    expect(fallbackLocale).toBe(false)
  })
})
