import type { ClientField } from 'payload'

import { describe, expect, it } from 'vitest'

import { getTextFieldsToBeSearched } from './getTextFieldsToBeSearched.js'

describe('getTextFieldsToBeSearched', () => {
  const value: ClientField = { name: 'value', type: 'text', label: 'Submitted value' }
  const title: ClientField = { name: 'title', type: 'text', label: 'Title' }
  const fields: ClientField[] = [
    title,
    { name: 'value', type: 'text', label: 'Top-level value' },
    { name: 'submissionData', type: 'array', fields: [value] },
  ]

  it('should resolve an array subfield by its full path', () => {
    expect(getTextFieldsToBeSearched(['submissionData.value'], fields)).toEqual([value])
  })

  it('should allow the default placeholder when no search fields resolve', () => {
    expect(getTextFieldsToBeSearched(undefined, fields)).toBeNull()
    expect(getTextFieldsToBeSearched(['missing.value'], fields)).toEqual([])
  })

  it('should keep field order and ignore duplicate and unknown paths', () => {
    const paths = ['submissionData.value', 'missing.value', 'title', 'submissionData.value']

    expect(getTextFieldsToBeSearched(paths, fields)).toEqual([title, value])
  })

  it('should resolve array fields inside named tabs and groups', () => {
    const tabs: ClientField[] = [
      {
        type: 'tabs',
        tabs: [{ name: 'details', fields: [{ name: 'form', type: 'group', fields }] }],
      },
    ]

    expect(getTextFieldsToBeSearched(['details.form.submissionData.value'], tabs)).toEqual([value])
  })
})
