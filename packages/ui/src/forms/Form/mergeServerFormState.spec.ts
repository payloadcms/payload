import type { FormState } from 'payload'

import { describe, expect, it } from 'vitest'

import { mergeServerFormState } from './mergeServerFormState.js'

const customField = () => null

describe('mergeServerFormState nested row paths', () => {
  it('should accept a new field nested under an existing row', () => {
    const currentState: FormState = {
      fields: {
        rows: [{ id: 'row-1' }],
        value: 1,
      },
    }

    const serverState: FormState = {
      fields: {
        rows: [{ id: 'row-1' }],
      },
      'fields.0.myField': {
        customComponents: {
          Field: customField as never,
        },
        initialValue: 'hello',
        passesCondition: false,
        value: 'hello',
      },
    }

    const newState = mergeServerFormState({
      currentState,
      incomingState: serverState,
    })

    expect(newState['fields.0.myField']).toStrictEqual({
      customComponents: {
        Field: customField,
      },
      initialValue: 'hello',
      passesCondition: false,
      valid: true,
      value: 'hello',
    })
  })

  it('should accept a new field deeper nested under an existing row', () => {
    const currentState: FormState = {
      blocks: {
        rows: [{ blockType: 'text', id: 'row-1' }],
        value: 1,
      },
    }

    const serverState: FormState = {
      'blocks.0.group.myField': {
        value: 'nested',
      },
    }

    const newState = mergeServerFormState({
      currentState,
      incomingState: serverState,
    })

    expect(newState['blocks.0.group.myField']?.value).toBe('nested')
  })

  it('should drop a new field under a missing inner row', () => {
    const currentState: FormState = {
      outer: {
        rows: [{ id: 'row-a' }],
      },
      'outer.0.inner': {
        rows: [{ id: 'row-b' }],
      },
    }

    const serverState: FormState = {
      'outer.0.inner.1.x': {
        initialValue: 'nope',
        value: 'nope',
      },
    }

    const newState = mergeServerFormState({
      currentState,
      incomingState: serverState,
    })

    expect(newState['outer.0.inner.1.x']).toBeUndefined()
  })

  it('should still drop a new top-level field that is not flagged addedByServer', () => {
    const currentState: FormState = {
      fields: {
        rows: [{ id: 'row-1' }],
        value: 1,
      },
    }

    const serverState: FormState = {
      newField: {
        value: 'x',
      },
    }

    const newState = mergeServerFormState({
      currentState,
      incomingState: serverState,
    })

    expect(newState.newField).toBeUndefined()
  })

  it('should still drop a nested field for a row that does not exist in the previous state', () => {
    const currentState: FormState = {
      fields: {
        rows: [{ id: 'row-1' }],
        value: 1,
      },
    }

    const serverState: FormState = {
      'fields.1.myField': {
        value: 'hello',
      },
    }

    const newState = mergeServerFormState({
      currentState,
      incomingState: serverState,
    })

    expect(newState['fields.1.myField']).toBeUndefined()
  })

  it('should still strip server values for fields already in the previous state', () => {
    const currentState: FormState = {
      'fields.0.myField': {
        initialValue: 'local',
        value: 'local',
      },
    }

    const serverState: FormState = {
      'fields.0.myField': {
        customComponents: {
          Field: customField as never,
        },
        initialValue: 'server',
        value: 'server',
      },
    }

    const newState = mergeServerFormState({
      currentState,
      incomingState: serverState,
    })

    expect(newState['fields.0.myField']?.value).toBe('local')
    expect(newState['fields.0.myField']?.customComponents?.Field).toBe(customField)
  })

  it('should still accept fields flagged addedByServer nested under an existing row', () => {
    const currentState: FormState = {
      array: {
        rows: [{ id: '1' }],
      },
    }

    const serverState: FormState = {
      'array.0.customTextField': {
        addedByServer: true,
        initialValue: 'Test',
        value: 'Test',
      },
    }

    const newState = mergeServerFormState({
      currentState,
      incomingState: serverState,
    })

    expect(newState['array.0.customTextField']).toStrictEqual({
      initialValue: 'Test',
      passesCondition: true,
      valid: true,
      value: 'Test',
    })
  })
})
