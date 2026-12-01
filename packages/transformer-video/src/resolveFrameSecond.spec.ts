import { describe, expect, it } from 'vitest'

import { resolveFrameSecond } from './resolveFrameSecond.js'

describe('resolveFrameSecond', () => {
  it('should resolve a percentage against the duration', () => {
    expect(resolveFrameSecond({ durationInSeconds: 10, frameAt: '50%' })).toBe(5)
  })

  it('should use a number as seconds from the start', () => {
    expect(resolveFrameSecond({ durationInSeconds: 10, frameAt: 3 })).toBe(3)
  })

  it('should stay just before the end when the time is past the end', () => {
    expect(resolveFrameSecond({ durationInSeconds: 10, frameAt: 30 })).toBe(9.9)
    expect(resolveFrameSecond({ durationInSeconds: 10, frameAt: '100%' })).toBe(9.9)
  })

  it('should use the first frame for a percentage when the duration is not known', () => {
    expect(resolveFrameSecond({ durationInSeconds: undefined, frameAt: '50%' })).toBe(0)
  })

  it('should use the seconds as given when the duration is not known', () => {
    expect(resolveFrameSecond({ durationInSeconds: undefined, frameAt: 2 })).toBe(2)
  })
})
