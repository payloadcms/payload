import type { I18n } from '@payloadcms/translations'

import { initI18n } from '@payloadcms/translations'
import { formatDate, formatDocTitle } from '@payloadcms/ui/shared'
import { createClientCollectionConfig } from 'payload/shared'
import { expect } from 'vitest'

// eslint-disable-next-line payload/no-relative-monorepo-imports
import { formatTimeToNow } from '../../packages/ui/src/utilities/formatDocTitle/formatDateTitle.js'
import { test } from '../__helpers/int/vitest.js'
import { dateFieldsSlug } from './slugs.js'

test.suite('Date titles', { config: './config.ts' }, () => {
  let i18n: I18n

  test.beforeAll(async ({ config }) => {
    i18n = await initI18n({ config: config.i18n, context: 'client', language: 'en' })
  })

  test('should keep the original title when a date field contains invalid text', ({ config }) => {
    const collectionConfig = createClientCollectionConfig({
      collection: config.collections.find(({ slug }) => slug === dateFieldsSlug)!,
      defaultIDType: config.db.defaultIDType,
      i18n,
      importMap: {},
    })
    const data = { id: 1, default: 'invalid' }

    expect(
      formatDocTitle({ collectionConfig, data, dateFormat: config.admin.dateFormat, i18n }),
    ).toBe('invalid')
  })

  const invalidDates = [undefined, '', 'invalid', new Date(NaN), NaN, Infinity]

  test.each(invalidDates)(
    'should omit the invalid date %s with and without a time zone',
    (date) => {
      for (const timezone of [undefined, 'America/New_York']) {
        expect(formatDate({ date, i18n, pattern: 'yyyy-MM-dd HH:mm', timezone })).toBe('')
      }
    },
  )

  test.each(invalidDates)('should omit the invalid relative date %s', (date) => {
    expect(formatTimeToNow({ date, i18n })).toBe('')
  })

  test('should format a date in the configured time zone', () => {
    expect(
      formatDate({
        date: '2030-01-01T01:00:00Z',
        i18n,
        pattern: 'yyyy-MM-dd HH:mm',
        timezone: 'America/New_York',
      }),
    ).toBe('2029-12-31 20:00')
  })

  test('should format the Unix epoch as a valid date', () => {
    expect(formatDate({ date: 0, i18n, pattern: 'yyyy-MM-dd', timezone: 'UTC' })).toBe('1970-01-01')
    expect(formatTimeToNow({ date: 0, i18n })).not.toBe('')
  })
})
