import { describe, expect, it } from 'vitest'

import { baseTimezoneField } from './baseField.js'

describe('baseTimezoneField', () => {
  it('is hidden from edit form and disabled in list controls', () => {
    const field = baseTimezoneField({
      name: 'publishedAt_tz',
      options: [{ label: 'UTC', value: 'UTC' }],
    })

    expect(field.admin?.hidden).toBe(true)
    expect(field.admin?.disableBulkEdit).toBe(true)
    expect(field.admin?.disableGroupBy).toBe(true)
    expect(field.admin?.disableListColumn).toBe(true)
    expect(field.admin?.disableListFilter).toBe(true)
  })
})
