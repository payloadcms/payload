import { describe, expect, it } from 'vitest'

import { isFieldDisabled } from '../../isFieldDisabled.js'
import { baseTimezoneField } from './baseField.js'

const buildField = () =>
  baseTimezoneField({
    name: 'publishedAt_tz',
    label: 'Published At Tz',
    options: [{ label: 'London', value: 'Europe/London' }],
    defaultValue: 'Europe/London',
    required: false,
  })

describe('baseTimezoneField', () => {
  it('stays hidden in the edit form', () => {
    expect(buildField().admin?.hidden).toBe(true)
  })

  it('is disabled in every list control area', () => {
    const field = buildField()

    for (const area of ['bulkEdit', 'column', 'filter', 'groupBy'] as const) {
      expect(isFieldDisabled(field, area)).toBe(true)
    }
  })

  it('is not disabled in the edit form area', () => {
    expect(isFieldDisabled(buildField(), 'field')).toBe(false)
  })

  it('passes through name, label, options, defaultValue and required', () => {
    const field = buildField()

    expect(field.name).toBe('publishedAt_tz')
    expect(field.type).toBe('select')
    expect(field.label).toBe('Published At Tz')
    expect(field.options).toEqual([{ label: 'London', value: 'Europe/London' }])
    expect(field.defaultValue).toBe('Europe/London')
    expect(field.required).toBe(false)
  })
})
