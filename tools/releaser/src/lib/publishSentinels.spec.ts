import { describe, expect, it, vi } from 'vitest'

import { packagePublishList } from './publishList.js'
import { getSentinelShortNames, waitForSentinelVersions } from './publishSentinels.js'

const version = '4.0.0-beta.10'
const sentinelNames = ['@payloadcms/translations', 'payload', '@payloadcms/codemod']

/** Fake clock that advances only when the wait sleeps */
const fakeClock = () => {
  let time = 0
  return {
    now: () => time,
    sleep: vi.fn(async (ms: number) => {
      time += ms
    }),
  }
}

describe('getSentinelShortNames', () => {
  it('should pick the first, payload, and the last of the publish list', () => {
    expect(getSentinelShortNames({ publishList: packagePublishList })).toEqual([
      packagePublishList[0],
      'payload',
      packagePublishList.at(-1),
    ])
  })

  it('should follow the list by index when a package is appended', () => {
    expect(getSentinelShortNames({ publishList: [...packagePublishList, 'new-pkg'] }).at(-1)).toBe(
      'new-pkg',
    )
  })

  it('should not repeat payload when it is first or last', () => {
    expect(getSentinelShortNames({ publishList: ['payload', 'ui'] })).toEqual(['payload', 'ui'])
  })
})

describe('waitForSentinelVersions', () => {
  it('should return without sleeping when every sentinel already resolves', async () => {
    const clock = fakeClock()
    const isPublished = vi.fn(async () => true)

    await waitForSentinelVersions({ ...clock, isPublished, log: vi.fn(), sentinelNames, version })

    expect(isPublished).toHaveBeenCalledTimes(3)
    expect(clock.sleep).not.toHaveBeenCalled()
  })

  it('should poll only the pending sentinels until they resolve', async () => {
    const clock = fakeClock()
    let payloadChecks = 0
    const isPublished = vi.fn(async ({ name }: { name: string; version: string }) => {
      if (name !== 'payload') {
        return true
      }
      payloadChecks++
      return payloadChecks >= 3
    })

    await waitForSentinelVersions({ ...clock, isPublished, log: vi.fn(), sentinelNames, version })

    expect(clock.sleep).toHaveBeenCalledTimes(2)
    // 3 sentinels on the first round, then payload alone on the next two
    expect(isPublished).toHaveBeenCalledTimes(5)
    expect(isPublished).toHaveBeenCalledWith({ name: 'payload', version })
  })

  it('should count a registry error as not published and keep polling', async () => {
    const clock = fakeClock()
    const log = vi.fn()
    const isPublished = vi
      .fn(async (_args: { name: string; version: string }) => true)
      .mockRejectedValueOnce(new Error('503 Service Unavailable'))

    await waitForSentinelVersions({ ...clock, isPublished, log, sentinelNames, version })

    expect(clock.sleep).toHaveBeenCalledOnce()
    expect(log).toHaveBeenCalledWith(expect.stringContaining('503 Service Unavailable'))
  })

  it('should warn with the pending sentinels and return when the timeout passes', async () => {
    const clock = fakeClock()
    const log = vi.fn()
    const isPublished = vi.fn(
      async ({ name }: { name: string; version: string }) => name !== 'payload',
    )

    await waitForSentinelVersions({
      ...clock,
      intervalMs: 10_000,
      isPublished,
      log,
      sentinelNames,
      timeoutMs: 30_000,
      version,
    })

    expect(clock.sleep).toHaveBeenCalledTimes(3)
    expect(log).toHaveBeenLastCalledWith(
      '::warning title=npm version not resolved::payload did not resolve 4.0.0-beta.10 on npm within 30s; continuing.',
    )
  })
})
