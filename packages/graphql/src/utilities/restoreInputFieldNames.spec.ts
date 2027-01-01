import type { FlattenedField } from 'payload'

import { describe, expect, it } from 'vitest'

import { restoreInputFieldNames } from './restoreInputFieldNames.js'

const fields = [
  { name: 'my-text', type: 'text' },
  { name: 'plain', type: 'text' },
  { name: 'my-json', type: 'json' },
  {
    name: 'my-array',
    type: 'array',
    flattenedFields: [{ name: 'row-text', type: 'text' }],
  },
  {
    name: 'my-tab',
    type: 'tab',
    flattenedFields: [
      { name: 'my-group', type: 'group', flattenedFields: [{ name: 'deep-text', type: 'text' }] },
    ],
  },
] as FlattenedField[]

describe('restoreInputFieldNames', () => {
  it('should restore names at every level', () => {
    expect(
      restoreInputFieldNames(fields, {
        my_array: [{ id: '1', row_text: 'b' }],
        my_tab: { my_group: { deep_text: 'c' } },
        my_text: 'a',
        plain: 'd',
      }),
    ).toStrictEqual({
      'my-array': [{ id: '1', 'row-text': 'b' }],
      'my-tab': { 'my-group': { 'deep-text': 'c' } },
      'my-text': 'a',
      plain: 'd',
    })
  })

  it('should keep null, unknown keys and the contents of JSON values', () => {
    expect(
      restoreInputFieldNames(fields, {
        my_array: null,
        my_json: { my_text: 'untouched' },
        password: 'x',
      }),
    ).toStrictEqual({ 'my-array': null, 'my-json': { my_text: 'untouched' }, password: 'x' })
    expect(restoreInputFieldNames(fields, undefined)).toBeUndefined()
  })

  it('should prefer an exact name over a formatted one', () => {
    const colliding = [
      { name: 'my_text', type: 'text' },
      { name: 'my-text', type: 'text' },
    ] as FlattenedField[]

    expect(restoreInputFieldNames(colliding, { my_text: 'a' })).toStrictEqual({ my_text: 'a' })
  })
})
