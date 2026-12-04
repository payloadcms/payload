import type { I18nClient } from '@payloadcms/translations'
import type { ClientField } from 'payload'

import { describe, expect, it } from 'vitest'

import { reduceFieldsToOptions } from './reduceFieldsToOptions.js'

const i18n = { t: (key: string) => key } as unknown as I18nClient

const pathsOf = (fields: ClientField[]): string[] =>
  reduceFieldsToOptions({ fieldPermissions: true, fields, i18n }).map((field) => field.fieldPath)

describe('reduceFieldsToOptions', () => {
  it('should include a field that is disabled only on the edit form', () => {
    const fields = [
      { name: 'title', type: 'text' },
      { name: 'status', type: 'text', admin: { disabled: { field: true } } },
      { name: 'note', type: 'text', admin: { disabled: { filter: true } } },
      { name: 'secret', type: 'text', hidden: true },
      { name: 'internal', type: 'text', admin: { disabled: true } },
    ] as ClientField[]

    expect(pathsOf(fields)).toEqual(['title', 'status', 'note'])
  })

  it('should include an edit-form-disabled field nested in a group', () => {
    const fields = [
      {
        name: 'meta',
        type: 'group',
        fields: [{ name: 'status', type: 'text', admin: { disabled: { field: true } } }],
      },
    ] as ClientField[]

    expect(pathsOf(fields)).toEqual(['meta.status'])
  })
})
