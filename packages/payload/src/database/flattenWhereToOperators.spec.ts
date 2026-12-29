import { describe, expect, it } from 'vitest'

import type { Where } from '../types/index.js'

import { flattenWhereToOperators } from './flattenWhereToOperators.js'

describe('flattenWhereToOperators', () => {
  it('should flatten and/or operators to top-level operator maps', () => {
    const where: Where = {
      or: [{ title: { equals: 'a' } }, { and: [{ title: { equals: 'b' } }] }],
    }

    expect(flattenWhereToOperators(where)).toStrictEqual([{ equals: 'a' }, { equals: 'b' }])
  })

  it('should skip nullish entries and empty slots in and/or arrays', () => {
    // A sparse array or an explicit null must not crash Object.entries.
    // Cast needed: `Where` cannot express holes or nullish entries - that
    // invalid state is exactly what this test feeds in.
    const sparse = [, { title: { equals: 'b' } }]
    const where = {
      or: [undefined, { title: { equals: 'a' } }, null, ...sparse],
    } as unknown as Where

    expect(flattenWhereToOperators(where)).toStrictEqual([{ equals: 'a' }, { equals: 'b' }])
  })
})
