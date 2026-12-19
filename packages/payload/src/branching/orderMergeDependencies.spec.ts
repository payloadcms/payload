import { describe, expect, it } from 'vitest'

import { orderMergeDependencies } from './orderMergeDependencies.js'

describe('orderMergeDependencies', () => {
  it('should order a long chain of selected creates without exhausting the call stack', () => {
    const ids = Array.from({ length: 15_000 }, (_, index) => String(index))
    const dependencies = new Map(ids.slice(1).map((id, index) => [ids[index]!, new Set([id])]))

    const result = orderMergeDependencies({
      dependencies,
      initiallyBlockedChangeIDs: new Set(),
      selectedChangeIDs: new Set(ids),
    })

    expect(result.isBlockedOnlyByCycle).toBe(false)
    expect([...result.orderedIDs]).toEqual(ids.reverse())
  })
})
