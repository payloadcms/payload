import type { Field, PayloadRequest } from 'payload'

import { describe, expect, it } from 'vitest'

import { resolveAllFilterOptions } from './resolveAllFilterOptions.js'

const relationship = ({
  admin,
  hidden,
  name,
}: {
  admin?: Field['admin']
  hidden?: boolean
  name: string
}): Field =>
  ({
    name,
    type: 'relationship',
    relationTo: 'users',
    filterOptions: { active: { equals: true } },
    admin,
    hidden,
  }) as Field

describe('resolveAllFilterOptions', () => {
  it('should resolve filter options for a relationship disabled only on the edit form', async () => {
    const resolved = await resolveAllFilterOptions({
      fields: [
        relationship({ name: 'author', admin: { disabled: { field: true } } }),
        relationship({ name: 'editor', admin: { disabled: { filter: true } } }),
        relationship({ name: 'secret', hidden: true }),
        relationship({ name: 'internal', admin: { disabled: true } }),
      ],
      req: {} as PayloadRequest,
    })

    expect(resolved.has('author')).toBe(true)
    expect(resolved.get('author')).toEqual({ users: { active: { equals: true } } })
    expect(resolved.has('editor')).toBe(true)
    expect(resolved.has('secret')).toBe(false)
    expect(resolved.has('internal')).toBe(false)
  })

  it('should resolve filter options for an edit-form-disabled relationship nested in a group', async () => {
    const resolved = await resolveAllFilterOptions({
      fields: [
        {
          name: 'meta',
          type: 'group',
          fields: [relationship({ name: 'author', admin: { disabled: { field: true } } })],
        } as Field,
      ],
      req: {} as PayloadRequest,
    })

    expect(resolved.has('meta.author')).toBe(true)
  })
})
