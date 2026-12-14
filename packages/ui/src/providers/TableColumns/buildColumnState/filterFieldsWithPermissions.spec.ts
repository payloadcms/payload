import type { ClientField } from 'payload'

import { describe, expect, it } from 'vitest'

import { filterFieldsWithPermissions } from './filterFieldsWithPermissions.js'

const namesOf = (fields: ClientField[]): string[] =>
  fields.flatMap((field) => ('name' in field && field.name ? [field.name] : []))

describe('filterFieldsWithPermissions', () => {
  it('should keep a field that is disabled only on the edit form', () => {
    const fields = [
      { name: 'title', type: 'text' },
      { name: 'status', type: 'text', admin: { disabled: { field: true } } },
      { name: 'note', type: 'text', admin: { disabled: { column: true } } },
      { name: 'secret', type: 'text', hidden: true },
      { name: 'internal', type: 'text', admin: { disabled: true } },
    ] as ClientField[]

    expect(namesOf(filterFieldsWithPermissions({ fieldPermissions: true, fields }))).toEqual([
      'title',
      'status',
    ])
  })

  it('should still omit a field the user cannot read', () => {
    const fields = [
      { name: 'title', type: 'text' },
      { name: 'status', type: 'text', admin: { disabled: { field: true } } },
    ] as ClientField[]

    const filtered = filterFieldsWithPermissions({
      fieldPermissions: {
        title: { read: true },
        status: { read: false },
      } as unknown as Parameters<typeof filterFieldsWithPermissions>[0]['fieldPermissions'],
      fields,
    })

    expect(namesOf(filtered)).toEqual(['title'])
  })

  it('should not throw when a disabled group contains a named tab and permissions are undefined', () => {
    const fields = [
      {
        name: 'meta',
        type: 'group',
        admin: { disabled: { field: true } },
        fields: [
          {
            type: 'tabs',
            tabs: [
              {
                name: 'seo',
                fields: [{ name: 'title', type: 'text' }],
              },
            ],
          },
        ],
      },
    ] as ClientField[]

    expect(() => filterFieldsWithPermissions({ fields })).not.toThrow()
    expect(namesOf(filterFieldsWithPermissions({ fields }))).toEqual(['meta'])
  })
})
