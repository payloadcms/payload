import { describe, expect, it, vi } from 'vitest'

import { generateReindexHandler } from './generateReindexHandler.js'

vi.mock('payload', async (importOriginal) => {
  const actual = await importOriginal()
  return {
    ...actual,
    addLocalesToRequestFromData: () => {},
    commitTransaction: vi.fn(async () => {}),
    getAccessResults: vi.fn(async () => ({
      collections: { search: { delete: true, update: true } },
    })),
    headersWithCors: ({ headers }: { headers: Headers }) => headers,
    initTransaction: vi.fn(async () => false),
    killTransaction: vi.fn(async () => {}),
  }
})

describe('generateReindexHandler fallbackLocale', () => {
  it('passes the default locale resolved fallback to each batch read', async () => {
    const localization = {
      defaultLocale: 'en',
      fallback: true,
      localeCodes: ['en', 'es', 'fr', 'pt'],
      locales: [
        { code: 'en', fallbackLocale: 'fr' },
        { code: 'es' },
        { code: 'fr' },
        { code: 'pt', fallbackLocale: 'es' },
      ],
    }

    const fallbackAtBatchRead: unknown[] = []

    const titles: Record<string, string> = {
      en: 'Title EN',
      es: 'Titulo ES',
      fr: 'Titre FR',
    }

    const find = vi.fn(async (args: { collection: string; page?: number }) => {
      if (args.collection === 'posts') {
        fallbackAtBatchRead.push(req.fallbackLocale)
        return { docs: [{ _status: 'published', id: args.page, title: 'Title EN' }] }
      }
      return { docs: [{ id: 99, priority: 0 }] }
    })

    const findByID = vi.fn(async (args: { fallbackLocale?: unknown }) => {
      req.fallbackLocale = args.fallbackLocale as string
      return {
        _status: 'published',
        id: 1,
        title: titles[args.fallbackLocale as string] || 'Title EN',
      }
    })

    const payload = {
      collections: { posts: { config: {} }, search: { config: {} } },
      config: { localization },
      count: vi.fn(async () => ({ totalDocs: 2 })),
      create: vi.fn(async () => ({})),
      delete: vi.fn(async () => ({})),
      find,
      findByID,
      logger: { error: vi.fn() },
      update: vi.fn(async () => ({})),
    }

    const req = {
      context: {} as Record<string, unknown>,
      fallbackLocale: 'en' as unknown,
      json: async () => ({ collections: ['posts'] }),
      locale: 'en',
      payload,
      t: (key: string) => key,
      user: { collection: 'users', id: 1 },
    }
    req.payload = payload as never

    const handler = generateReindexHandler({
      beforeSync: ({ originalDoc, searchDoc }) => ({
        ...searchDoc,
        title: originalDoc.title,
      }),
      collections: ['posts'],
      reindexBatchSize: 1,
      syncDrafts: true,
    } as never)

    const res = await handler(req as never)

    expect(res.status).toBe(200)

    const batchReads = find.mock.calls
      .map(([args]) => args)
      .filter((args) => args.collection === 'posts')

    expect(batchReads).toHaveLength(2)
    expect(batchReads[0]).toEqual(expect.objectContaining({ fallbackLocale: 'fr', locale: 'en' }))
    expect(fallbackAtBatchRead[1]).toBe('es')
    expect(batchReads[1]).toEqual(expect.objectContaining({ fallbackLocale: 'fr', locale: 'en' }))
  })
})
