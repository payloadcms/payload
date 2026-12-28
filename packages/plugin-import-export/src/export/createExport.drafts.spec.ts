import type { PayloadRequest, SanitizedCollectionConfig } from 'payload'

import { describe, expect, it, vi } from 'vitest'

import { createExport } from './createExport.js'

const createRequest = (versions: SanitizedCollectionConfig['versions']): PayloadRequest => {
  const flattenedFields = [{ name: 'title', type: 'text' }]
  const collectionConfig = {
    flattenedFields,
    fields: flattenedFields,
    slug: 'posts',
    versions,
  } as unknown as SanitizedCollectionConfig

  return {
    payload: {
      config: {
        collections: [collectionConfig],
      },
      count: vi.fn().mockResolvedValue({ totalDocs: 1 }),
      find: vi.fn().mockResolvedValue({
        docs: [{ title: 'Quarterly summary' }],
        hasNextPage: false,
      }),
      logger: {
        debug: vi.fn(),
        error: vi.fn(),
      },
    },
    t: vi.fn(),
    user: {
      collection: 'users',
      id: 'user-id',
    },
  } as unknown as PayloadRequest
}

const exportWhere = async (versions: SanitizedCollectionConfig['versions']) => {
  const req = createRequest(versions)

  const response = await createExport({
    collectionSlug: 'posts',
    download: true,
    exportCollection: 'exports',
    fields: ['title'],
    format: 'csv',
    id: 'export-id',
    name: 'quarterly-report',
    req,
    userCollection: '',
    userID: '',
  })
  await response.text()

  return vi.mocked(req.payload.count).mock.calls[0]?.[0]?.where
}

describe('createExport drafts filter', () => {
  it('does not filter by _status when versions are enabled without drafts', async () => {
    // The v4 default for every collection: versions on, drafts off, no _status field.
    const where = await exportWhere({ drafts: false, maxPerDoc: 100 })

    expect(JSON.stringify(where)).not.toContain('_status')
  })

  it('filters by _status when drafts are enabled', async () => {
    const where = await exportWhere({
      drafts: { autosave: false, localizeStatus: false, schedulePublish: false, validate: false },
      maxPerDoc: 100,
    })

    expect(JSON.stringify(where)).toContain('_status')
  })
})
