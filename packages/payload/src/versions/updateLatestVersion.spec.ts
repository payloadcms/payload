import { describe, expect, it, vi } from 'vitest'

import type { SanitizedCollectionConfig } from '../collections/config/types.js'
import type { SanitizedGlobalConfig } from '../globals/config/types.js'
import type { Payload } from '../index.js'

import { APIError } from '../errors/APIError.js'
import { ValidationError } from '../errors/ValidationError.js'
import { updateLatestVersion } from './updateLatestVersion.js'

const latestVersion = {
  id: 'version-1',
  createdAt: '2026-12-19T00:00:00.000Z',
  parent: 'doc-1',
  updatedAt: '2026-12-19T00:00:00.000Z',
  version: { title: 'before' },
}

// The function only reads `slug` from the collection/global config and the
// `db`/`logger` surface from Payload, so the mocks stay minimal.
const collection = { slug: 'notes' } as SanitizedCollectionConfig
const global = { slug: 'settings' } as SanitizedGlobalConfig

function mockPayload(db: Record<string, ReturnType<typeof vi.fn>>): Payload {
  return {
    db,
    logger: { warn: vi.fn() },
  } as unknown as Payload
}

describe('updateLatestVersion', () => {
  it('rethrows an APIError from updateVersion instead of falling back', async () => {
    const findVersions = vi.fn().mockResolvedValue({ docs: [latestVersion] })
    const payload = mockPayload({
      findVersions,
      updateVersion: vi.fn().mockRejectedValue(new APIError('Refused', 409)),
    })

    await expect(
      updateLatestVersion({
        collection,
        id: 'doc-1',
        now: '2026-12-19T01:00:00.000Z',
        payload,
        versionData: { title: 'after' },
      }),
    ).rejects.toThrow('Refused')
    // No follow-up query: the refusal is not treated as a concurrent write.
    expect(findVersions).toHaveBeenCalledTimes(1)
  })

  it('rethrows an APIError from updateGlobalVersion instead of falling back', async () => {
    const findGlobalVersions = vi.fn().mockResolvedValue({ docs: [latestVersion] })
    const payload = mockPayload({
      findGlobalVersions,
      updateGlobalVersion: vi.fn().mockRejectedValue(new APIError('Refused', 409)),
    })

    await expect(
      updateLatestVersion({
        global,
        now: '2026-12-19T01:00:00.000Z',
        payload,
        versionData: { title: 'after' },
      }),
    ).rejects.toThrow('Refused')
    expect(findGlobalVersions).toHaveBeenCalledTimes(1)
  })

  // A ValidationError from the adapter is how the concurrent-write race
  // surfaces on Drizzle (unique constraint on the locale index), so it must
  // keep using the fallback instead of being rethrown like other APIErrors.
  it('falls back when updateVersion fails with a ValidationError', async () => {
    const freshVersion = { ...latestVersion, updatedAt: '2026-12-19T00:30:00.000Z' }
    const payload = mockPayload({
      findVersions: vi
        .fn()
        .mockResolvedValueOnce({ docs: [latestVersion] })
        .mockResolvedValueOnce({ docs: [freshVersion] }),
      updateVersion: vi.fn().mockRejectedValue(
        new ValidationError({
          collection: 'notes',
          errors: [{ message: 'Value must be unique', path: '_parent_id' }],
        }),
      ),
    })

    await expect(
      updateLatestVersion({
        collection,
        id: 'doc-1',
        now: '2026-12-19T01:00:00.000Z',
        payload,
        versionData: { title: 'after' },
      }),
    ).resolves.toStrictEqual(freshVersion)
  })

  it('falls back when updateGlobalVersion fails with a ValidationError', async () => {
    const freshVersion = { ...latestVersion, updatedAt: '2026-12-19T00:30:00.000Z' }
    const payload = mockPayload({
      findGlobalVersions: vi
        .fn()
        .mockResolvedValueOnce({ docs: [latestVersion] })
        .mockResolvedValueOnce({ docs: [freshVersion] }),
      updateGlobalVersion: vi.fn().mockRejectedValue(
        new ValidationError({
          errors: [{ message: 'Value must be unique', path: '_parent_id' }],
          global: 'settings',
        }),
      ),
    })

    await expect(
      updateLatestVersion({
        global,
        now: '2026-12-19T01:00:00.000Z',
        payload,
        versionData: { title: 'after' },
      }),
    ).resolves.toStrictEqual(freshVersion)
  })

  it('returns the concurrent write when updateVersion fails with another error', async () => {
    const freshVersion = { ...latestVersion, updatedAt: '2026-12-19T00:30:00.000Z' }
    const payload = mockPayload({
      findVersions: vi
        .fn()
        .mockResolvedValueOnce({ docs: [latestVersion] })
        .mockResolvedValueOnce({ docs: [freshVersion] }),
      updateVersion: vi.fn().mockRejectedValue(new Error('unique constraint')),
    })

    await expect(
      updateLatestVersion({
        collection,
        id: 'doc-1',
        now: '2026-12-19T01:00:00.000Z',
        payload,
        versionData: { title: 'after' },
      }),
    ).resolves.toStrictEqual(freshVersion)
  })

  it('returns undefined when updateVersion fails and no concurrent write landed', async () => {
    const payload = mockPayload({
      findVersions: vi.fn().mockResolvedValue({ docs: [latestVersion] }),
      updateVersion: vi.fn().mockRejectedValue(new Error('unique constraint')),
    })

    await expect(
      updateLatestVersion({
        collection,
        id: 'doc-1',
        now: '2026-12-19T01:00:00.000Z',
        payload,
        versionData: { title: 'after' },
      }),
    ).resolves.toBeUndefined()
  })
})
