import { describe, expect, it } from 'vitest'

import { baseTimezoneField } from './baseField.js'

describe('baseTimezoneField', () => {
  it('should keep the timezone companion out of list controls', () => {
    const field = baseTimezoneField({
      name: 'publishedAt_tz',
      options: [{ label: 'London', value: 'Europe/London' }],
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
