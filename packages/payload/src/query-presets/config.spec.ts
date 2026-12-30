import { describe, expect, it } from 'vitest'

import type { Config } from '../config/types.js'
import type { Field } from '../fields/config/types.js'

import { getQueryPresetsConfig } from './config.js'

/** A `t` that returns the key with its variables, so a test sees which text a label asks for. */
const t = (key: string, vars?: Record<string, unknown>) =>
  vars ? `${key} ${JSON.stringify(vars)}` : key

const i18n = { fallbackLanguage: 'en', language: 'en', t } as never

const resolve = (label: unknown) => (typeof label === 'function' ? label({ i18n, t }) : label)

const findField = (fields: Field[], name: string): Field | undefined => {
  for (const field of fields) {
    if ('name' in field && field.name === name) {
      return field
    }
    if ('fields' in field) {
      const found = findField(field.fields, name)
      if (found) {
        return found
      }
    }
  }
}

describe('getQueryPresetsConfig', () => {
  const config = { collections: [], queryPresets: {} } as unknown as Config
  const { fields } = getQueryPresetsConfig(config)

  it('labels its own fields with translation keys', () => {
    expect(resolve(findField(fields, 'groupBy')?.label)).toBe('general:groupBy')
    expect(resolve(findField(fields, 'columns')?.label)).toBe('general:columns')
    expect(resolve(findField(fields, 'where')?.label)).toBe('general:filters')
    expect(resolve(findField(fields, 'isShared')?.label)).toBe('general:isShared')
    expect(resolve(findField(fields, 'users')?.label)).toBe('general:users')
  })

  it('labels each operation and its constraint options with translation keys', () => {
    const access = findField(fields, 'access')
    const sections = access && 'fields' in access ? access.fields : []

    expect(sections.map((section) => resolve('label' in section && section.label))).toEqual([
      'general:read',
      'general:update',
      'general:delete',
    ])

    const read = findField(sections, 'read')
    const constraint = read && findField([read], 'constraint')

    expect(resolve(constraint?.label)).toBe('general:specifyWhoCanRead {"label":"Preset"}')
    expect(
      constraint && 'options' in constraint
        ? constraint.options.map((option) => typeof option === 'object' && resolve(option.label))
        : [],
    ).toEqual(['general:everyone', 'general:onlyMe', 'general:specificUsers'])
  })
})
