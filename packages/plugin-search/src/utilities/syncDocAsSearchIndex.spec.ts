import type { PayloadRequest } from 'payload'

import { describe, expect, it, vi } from 'vitest'

import type { SyncDocArgs } from '../types.js'

import { syncDocAsSearchIndex } from './syncDocAsSearchIndex.js'

describe('syncDocAsSearchIndex', () => {
  it.each([
    { isLocalized: false, operation: 'create' as const },
    { isLocalized: false, operation: 'update' as const },
    { isLocalized: true, operation: 'create' as const },
    { isLocalized: true, operation: 'update' as const },
  ])(
    'should sync the same document to both search collections on $operation (localized: $isLocalized)',
    async ({ isLocalized, operation }) => {
      const { args, create, update } = buildSyncArgs({ isLocalized, operation })

      await syncDocAsSearchIndex(args)
      await syncDocAsSearchIndex({
        ...args,
        pluginConfig: {
          ...args.pluginConfig,
          searchOverrides: { slug: 'secondary-search' },
        },
      })

      const write = operation === 'create' ? create : update

      expect(write).toHaveBeenCalledTimes(2)
      for (const collection of ['search', 'secondary-search']) {
        expect(write).toHaveBeenCalledWith(
          expect.objectContaining({
            collection,
            data: expect.objectContaining({
              doc: { relationTo: 'posts', value: 'post-1' },
              title: 'Shared document',
            }),
          }),
        )
      }
    },
  )

  it('should prevent duplicate syncing within each search collection', async () => {
    const { args, create } = buildSyncArgs({})

    for (const slug of ['search', 'secondary-search']) {
      const indexArgs = {
        ...args,
        pluginConfig: { ...args.pluginConfig, searchOverrides: { slug } },
      }

      await syncDocAsSearchIndex(indexArgs)
      await syncDocAsSearchIndex(indexArgs)
    }

    expect(create.mock.calls.map(([{ collection }]) => collection)).toEqual([
      'search',
      'secondary-search',
    ])
  })

  it('should sync each locale independently within each search collection', async () => {
    const { args, create } = buildSyncArgs({ isLocalized: true })

    for (const slug of ['search', 'secondary-search']) {
      for (const locale of ['en', 'es']) {
        await syncDocAsSearchIndex({
          ...args,
          locale,
          pluginConfig: { ...args.pluginConfig, searchOverrides: { slug } },
        })
      }
    }

    expect(create.mock.calls.map(([{ collection, locale }]) => ({ collection, locale }))).toEqual([
      { collection: 'search', locale: 'en' },
      { collection: 'search', locale: 'es' },
      { collection: 'secondary-search', locale: 'en' },
      { collection: 'secondary-search', locale: 'es' },
    ])
  })
})

function buildSyncArgs({
  isLocalized = false,
  operation = 'create',
}: {
  isLocalized?: boolean
  operation?: 'create' | 'update'
}) {
  const create = vi.fn<(args: { collection: string; locale?: string }) => Promise<unknown>>()
  const update = vi.fn<(args: { collection: string; locale?: string }) => Promise<unknown>>()
  const req = {
    context: {},
    locale: isLocalized ? 'en' : undefined,
    payload: {
      config: { localization: isLocalized ? { defaultLocale: 'en' } : false },
      create,
      find: vi.fn().mockResolvedValue({ docs: [{ id: 'search-doc-1' }] }),
      logger: { error: vi.fn() },
      update,
    },
  } as unknown as PayloadRequest
  const doc = { id: 'post-1', title: 'Shared document' }
  const args: SyncDocArgs = {
    collection: 'posts',
    data: doc,
    doc,
    operation,
    pluginConfig: { reindexBatchSize: 50, syncDrafts: false },
    req,
  }

  return { args, create, update }
}
