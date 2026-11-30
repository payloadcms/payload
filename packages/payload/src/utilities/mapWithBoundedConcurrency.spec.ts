import { describe, expect, it } from 'vitest'

import { mapWithBoundedConcurrency } from './mapWithBoundedConcurrency.js'

const wait = (milliseconds: number) => new Promise((resolve) => setTimeout(resolve, milliseconds))

describe('mapWithBoundedConcurrency', () => {
  it('should keep the item order when later items finish first', async () => {
    const results = await mapWithBoundedConcurrency({
      items: [30, 10, 20],
      mapper: async ({ item }) => {
        await wait(item)
        return item
      },
    })

    expect(results).toEqual([30, 10, 20])
  })

  it('should run at most 4 items at once by default', async () => {
    let inFlight = 0
    let maxInFlight = 0

    await mapWithBoundedConcurrency({
      items: Array.from({ length: 10 }, (_, index) => index),
      mapper: async () => {
        inFlight += 1
        maxInFlight = Math.max(maxInFlight, inFlight)
        await wait(5)
        inFlight -= 1
      },
    })

    expect(maxInFlight).toBe(4)
  })

  it('should run at most the given number of items at once', async () => {
    let inFlight = 0
    let maxInFlight = 0

    await mapWithBoundedConcurrency({
      concurrency: 2,
      items: Array.from({ length: 10 }, (_, index) => index),
      mapper: async () => {
        inFlight += 1
        maxInFlight = Math.max(maxInFlight, inFlight)
        await wait(5)
        inFlight -= 1
      },
    })

    expect(maxInFlight).toBe(2)
  })

  it('should start no new item after an item fails', async () => {
    const started: number[] = []

    await expect(
      mapWithBoundedConcurrency({
        concurrency: 1,
        items: [0, 1, 2],
        mapper: async ({ item }) => {
          started.push(item)
          await wait(1)
          if (item === 0) {
            throw new Error('first item failed')
          }
        },
      }),
    ).rejects.toThrow('first item failed')

    expect(started).toEqual([0])
  })

  it('should reject only after the items that were running when one failed finish', async () => {
    const finished: number[] = []

    await expect(
      mapWithBoundedConcurrency({
        items: [0, 1],
        mapper: async ({ item }) => {
          if (item === 0) {
            throw new Error('first item failed')
          }

          await wait(10)
          finished.push(item)
        },
      }),
    ).rejects.toThrow('first item failed')

    expect(finished).toEqual([1])
  })

  it('should return an empty list for no items', async () => {
    await expect(
      mapWithBoundedConcurrency({ items: [], mapper: () => Promise.resolve(1) }),
    ).resolves.toEqual([])
  })
})
