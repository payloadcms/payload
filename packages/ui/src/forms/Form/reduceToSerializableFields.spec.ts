import type { FormState } from 'payload'

import { createElement } from 'react'
import { describe, expect, it } from 'vitest'

import { reduceToSerializableFields } from './reduceToSerializableFields.js'

// A rendered component whose props reach the Payload instance, which refers back to itself
const circular: Record<string, unknown> = {}
circular.self = circular
const element = createElement('span', { payload: circular })

const formState = (): FormState => ({
  items: {
    customComponents: { RowLabel: element },
    rows: [
      { id: 'row-1', customComponents: { RowLabel: element } },
      { id: 'row-2', collapsed: true, customComponents: { RowLabel: element } },
    ],
    validate: () => true,
    value: 2,
  },
  title: { initialValue: 'Hello', value: 'Hello' },
})

describe('reduceToSerializableFields', () => {
  it('removes custom components from array and blocks rows', () => {
    const result = reduceToSerializableFields(formState())

    expect(result.items).toEqual({
      rows: [{ id: 'row-1' }, { id: 'row-2', collapsed: true }],
      value: 2,
    })
    expect(() => JSON.stringify(result)).not.toThrow()
  })

  it('keeps fields without rows as they are, minus their blacklisted keys', () => {
    expect(reduceToSerializableFields(formState()).title).toEqual({
      initialValue: 'Hello',
      value: 'Hello',
    })
  })

  it('does not change the form state it was given', () => {
    const state = formState()
    reduceToSerializableFields(state)

    expect(state.items?.customComponents?.RowLabel).toBe(element)
    expect(state.items?.rows?.[0]?.customComponents?.RowLabel).toBe(element)
  })
})
