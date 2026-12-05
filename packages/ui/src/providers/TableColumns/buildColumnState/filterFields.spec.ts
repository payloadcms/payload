import type { ClientField, Field } from 'payload'

import { describe, expect, it } from 'vitest'

import { filterFields } from './filterFields.js'

const namesOf = (fields: (ClientField | Field)[]): string[] =>
  fields.flatMap((field) => ('name' in field && field.name ? [field.name] : []))

describe('filterFields', () => {
  it('should keep a field that is disabled only on the edit form', () => {
    const fields = [
      { name: 'title', type: 'text' },
      {
        name: 'status',
        type: 'select',
        options: ['draft', 'sent'],
        admin: { disabled: { field: true } },
      },
      { name: 'note', type: 'text', admin: { disabled: { column: true } } },
    ] as Field[]

    expect(namesOf(filterFields(fields))).toEqual(['title', 'status'])
  })

  it('should omit fields that are hidden or disabled on every admin surface', () => {
    const fields = [
      { name: 'title', type: 'text' },
      { name: 'secret', type: 'text', hidden: true },
      { name: 'internal', type: 'text', admin: { disabled: true } },
    ] as Field[]

    expect(namesOf(filterFields(fields))).toEqual(['title'])
  })

  it('should keep an edit-form-disabled field nested in a group or tabs', () => {
    const fields = [
      {
        name: 'meta',
        type: 'group',
        fields: [{ name: 'status', type: 'text', admin: { disabled: { field: true } } }],
      },
      {
        type: 'tabs',
        tabs: [
          {
            label: 'Content',
            fields: [{ name: 'note', type: 'text', admin: { disabled: { field: true } } }],
          },
        ],
      },
    ] as Field[]

    const filtered = filterFields(fields)
    const group = filtered[0]
    const tabs = filtered[1]

    expect(group && 'fields' in group ? namesOf(group.fields) : []).toEqual(['status'])
    expect(tabs && 'tabs' in tabs ? namesOf(tabs.tabs[0].fields) : []).toEqual(['note'])
  })

  it('should keep the id field unless the column area itself is disabled', () => {
    const fields = [
      { name: 'id', type: 'text', hidden: true },
      { name: 'status', type: 'text', admin: { disabled: { field: true } } },
      { name: 'note', type: 'text', admin: { disabled: { column: true } } },
    ] as Field[]

    expect(namesOf(filterFields(fields))).toEqual(['id', 'status'])

    const columnDisabledId = [
      { name: 'id', type: 'text', admin: { disabled: { column: true } } },
    ] as Field[]

    expect(namesOf(filterFields(columnDisabledId))).toEqual([])
  })
})
