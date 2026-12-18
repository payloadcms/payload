import { describe, expect, it } from 'vitest'

import { baseTimezoneField } from './baseField.js'

describe('baseTimezoneField', () => {
  it('is hidden from edit form and disabled in list controls', () => {
    const field = baseTimezoneField({
      name: 'publishedAt_tz',
      options: [{ label: 'UTC', value: 'UTC' }],
    })

    expect(field.admin?.hidden).toBe(true)
    expect(field.admin?.disabled).toEqual({
      bulkEdit: true,
      column: true,
      filter: true,
      groupBy: true,
    })
  })
})
