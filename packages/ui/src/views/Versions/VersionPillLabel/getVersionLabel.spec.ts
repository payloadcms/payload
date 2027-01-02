import type { TFunction } from '@payloadcms/translations'

import { describe, expect, it } from 'vitest'

import { getVersionLabel } from './getVersionLabel.js'

const t = ((key: string) => key) as unknown as TFunction

describe('getVersionLabel', () => {
  it('returns currentDraft for the latest draft when _status is a string', () => {
    const result = getVersionLabel({
      currentLocale: 'en',
      latestDraftVersion: {
        id: 'v3',
        updatedAt: '2026-01-03T00:00:00.000Z',
      },
      t,
      version: {
        id: 'v3',
        version: {
          _status: 'draft',
          updatedAt: '2026-01-03T00:00:00.000Z',
        },
      },
    })

    expect(result.name).toBe('currentDraft')
    expect(result.label).toBe('version:currentDraft')
  })

  it('resolves a per-locale _status object using currentLocale', () => {
    const latestDraft = {
      id: 'v3',
      updatedAt: '2026-01-03T00:00:00.000Z',
    }
    const currentlyPublished = {
      id: 'v2',
      updatedAt: '2026-01-02T00:00:00.000Z',
      version: {
        updatedAt: '2026-01-02T00:00:00.000Z',
      },
    }

    const draftResult = getVersionLabel({
      currentLocale: 'en',
      currentlyPublishedVersion: currentlyPublished,
      latestDraftVersion: latestDraft,
      t,
      version: {
        id: 'v3',
        version: {
          _status: { de: 'published', en: 'draft' },
          updatedAt: '2026-01-03T00:00:00.000Z',
        },
      },
    })

    expect(draftResult.name).toBe('currentDraft')
    expect(draftResult.label).toBe('version:currentDraft')

    const publishedResult = getVersionLabel({
      currentLocale: 'en',
      currentlyPublishedVersion: currentlyPublished,
      latestDraftVersion: latestDraft,
      t,
      version: {
        id: 'v2',
        version: {
          _status: { de: 'draft', en: 'published' },
          updatedAt: '2026-01-02T00:00:00.000Z',
        },
      },
    })

    expect(publishedResult.name).toBe('currentlyPublished')
    expect(publishedResult.label).toBe('version:currentlyPublished')
  })

  it('returns draft for a per-locale draft superseded by a newer published version', () => {
    const result = getVersionLabel({
      currentLocale: 'de',
      currentlyPublishedVersion: {
        id: 'v4',
        updatedAt: '2026-01-04T00:00:00.000Z',
        version: {
          updatedAt: '2026-01-04T00:00:00.000Z',
        },
      },
      latestDraftVersion: {
        id: 'v3',
        updatedAt: '2026-01-03T00:00:00.000Z',
      },
      t,
      version: {
        id: 'v3',
        version: {
          _status: { de: 'draft', en: 'published' },
          updatedAt: '2026-01-03T00:00:00.000Z',
        },
      },
    })

    expect(result.name).toBe('draft')
    expect(result.label).toBe('version:draft')
  })

  it('ignores legacy publishedLocale for a per-locale published status', () => {
    const currentlyPublished = {
      id: 'v2',
      updatedAt: '2026-01-02T00:00:00.000Z',
      version: {
        updatedAt: '2026-01-02T00:00:00.000Z',
      },
    }

    const enResult = getVersionLabel({
      currentLocale: 'en',
      currentlyPublishedVersion: currentlyPublished,
      t,
      version: {
        id: 'v2',
        publishedLocale: 'de',
        version: {
          _status: { de: 'published', en: 'published' },
          updatedAt: '2026-01-02T00:00:00.000Z',
        },
      },
    })

    expect(enResult.name).toBe('currentlyPublished')
    expect(enResult.label).toBe('version:currentlyPublished')

    const deResult = getVersionLabel({
      currentLocale: 'de',
      currentlyPublishedVersion: currentlyPublished,
      t,
      version: {
        id: 'v2',
        publishedLocale: 'de',
        version: {
          _status: { de: 'published', en: 'published' },
          updatedAt: '2026-01-02T00:00:00.000Z',
        },
      },
    })

    expect(deResult.name).toBe('currentlyPublished')
  })

  it('keeps the legacy publishedLocale check for scalar statuses', () => {
    const result = getVersionLabel({
      currentLocale: 'en',
      t,
      version: {
        id: 'v2',
        publishedLocale: 'de',
        version: {
          _status: 'published',
          updatedAt: '2026-01-02T00:00:00.000Z',
        },
      },
    })

    expect(result.name).toBe('currentDraft')
    expect(result.label).toBe('version:currentDraft')
  })
})
