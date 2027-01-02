import { describe, expect, it, vi } from 'vitest'

import { syncDocAsSearchIndex } from './syncDocAsSearchIndex.js'

describe('syncDocAsSearchIndex fallbackLocale', () => {
  it('passes the target locale resolved fallback explicitly to findByID', async () => {
    const findByID = vi.fn(async (args: { fallbackLocale?: unknown }) => ({
      _status: 'published',
      id: 1,
      title: args.fallbackLocale === 'es' ? 'Titulo ES' : 'Title EN',
    }))
    const create = vi.fn(async () => ({}))

    const localization = {
      defaultLocale: 'en',
      fallback: true,
      localeCodes: ['en', 'es', 'pt'],
      locales: [{ code: 'en' }, { code: 'es' }, { code: 'pt', fallbackLocale: 'es' }],
    }

    const payload = {
      config: { localization },
      create,
      findByID,
      logger: { error: vi.fn() },
    }

    const req = {
      context: {},
      fallbackLocale: 'en',
      locale: 'en',
      payload,
    }

    await syncDocAsSearchIndex({
      collection: 'posts',
      doc: { _status: 'published', id: 1, title: 'Title EN' },
      locale: 'pt',
      operation: 'create',
      pluginConfig: {
        beforeSync: ({ originalDoc, searchDoc }) => ({
          ...searchDoc,
          title: originalDoc.title,
        }),
        reindexBatchSize: 50,
        syncDrafts: false,
      },
      req,
    } as never)

    expect(findByID).toHaveBeenCalledTimes(1)
    expect(findByID).toHaveBeenCalledWith(
      expect.objectContaining({ fallbackLocale: 'es', locale: 'pt' }),
    )
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ title: 'Titulo ES' }),
        locale: 'pt',
      }),
    )
  })
})
