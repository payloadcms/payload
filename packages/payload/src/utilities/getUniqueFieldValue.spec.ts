import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { PayloadRequest } from '../types/index.js'

import { fieldValueExists } from './fieldValueExists.js'
import { getUniqueFieldValue } from './getUniqueFieldValue.js'

vi.mock('./fieldValueExists.js', () => ({ fieldValueExists: vi.fn() }))

const mockTaken = (isTaken: (index: number) => boolean) => {
  vi.mocked(fieldValueExists).mockImplementation(({ value }) => {
    const suffix = String(value).split('-')[1]

    return Promise.resolve(isTaken(suffix ? Number(suffix) : 0))
  })
}

const getValue = (startIndex: number) =>
  getUniqueFieldValue({
    collection: 'posts',
    field: 'slug',
    req: {} as PayloadRequest,
    startIndex,
    value: 'post',
  })

describe('getUniqueFieldValue', () => {
  beforeEach(() => {
    vi.mocked(fieldValueExists).mockReset()
  })

  it('should reuse a gap within the first suffixes', async () => {
    mockTaken((index) => index !== 7)

    await expect(getValue(0)).resolves.toBe('post-7')
  })

  it.each([0, 1])(
    'should return the next suffix after a long run when starting from %i',
    async (startIndex) => {
      mockTaken((index) => index < 1000)

      await expect(getValue(startIndex)).resolves.toBe('post-1000')
      expect(vi.mocked(fieldValueExists).mock.calls.length).toBeLessThan(80)
    },
  )

  it('should return a free suffix when later suffixes have gaps', async () => {
    const isTaken = (index: number) => index <= 52 || index === 54
    mockTaken(isTaken)

    const result = await getValue(1)

    expect(isTaken(Number(result.split('-')[1]))).toBe(false)
  })

  it.each([0, 1])(
    'should stop when every suffix is taken and starting from %i',
    async (startIndex) => {
      let calls = 0
      mockTaken(() => {
        calls++

        if (calls > 500) {
          throw new Error('Too many lookups')
        }

        return true
      })

      await expect(getValue(startIndex)).resolves.toMatch(/^post-\d+$/)
    },
  )
})
