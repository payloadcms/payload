import type { PayloadRequest } from '../types/index.js'

import { beforeEach, describe, expect, it, vi } from 'vitest'

import { getUniqueFieldValue } from './getUniqueFieldValue.js'

const taken = new Set<string>()
let checks = 0

vi.mock('./fieldValueExists.js', () => ({
  fieldValueExists: ({ value }: { value: string }) => {
    checks++
    if (checks > 1000) {
      throw new Error('too many existence checks')
    }
    return Promise.resolve(taken.has(value))
  },
}))

const unique = (startIndex?: number) =>
  getUniqueFieldValue({
    collection: 'posts',
    field: 'slug',
    req: {} as PayloadRequest,
    startIndex,
    value: 'post',
  })

describe('getUniqueFieldValue', () => {
  beforeEach(() => {
    taken.clear()
    checks = 0
    taken.add('post')
    for (let i = 1; i <= 50; i++) {
      taken.add(`post-${i}`)
    }
  })

  it('returns the suffix after an unbroken run past the first fifty', async () => {
    for (let i = 51; i <= 300; i++) {
      taken.add(`post-${i}`)
    }

    expect(await unique()).toBe('post-301')
    expect(checks).toBeLessThan(80)
  })

  it('finishes with exact suffixes when doubled suffixes pass 2^53', async () => {
    let suffix = 50n
    for (let i = 0; i < 70; i++) {
      suffix *= 2n
      taken.add(`post-${suffix}`)
    }

    expect(await unique()).toBe(`post-${suffix + 1n}`)
  })

  it('starts from the given index', async () => {
    taken.clear()

    expect(await unique(0)).toBe('post')
    expect(await unique(1)).toBe('post-1')
  })

  it.each([-50, -1, 0.5, 0.9999999999999999, NaN, Infinity, Number.MAX_SAFE_INTEGER])(
    'rejects a startIndex of %s before checking any value',
    async (startIndex) => {
      await expect(unique(startIndex)).rejects.toThrow(RangeError)
      expect(checks).toBe(0)
    },
  )
})
