import { describe, expect, it, vi } from 'vitest'

import { getAfterChangeHook } from './afterChange.js'

describe('upload replacement cleanup', () => {
  it.each([
    ['invoices', 'media/invoices', true, false],
    ['invoices', 'media/invoices', true, true],
    ['', 'media', false, false],
    ['media/invoices', 'media/invoices', false, false],
  ] as const)(
    'should compare object locations when replacing %s with %s (delete: %s, selected: %s)',
    async (oldPrefix, newPrefix, shouldDelete, isSelected) => {
      const handleDelete = vi.fn()
      const hook = getAfterChangeHook({
        adapter: { handleUpload: vi.fn(), handleDelete } as never,
        collection: { slug: 'media' } as never,
        collectionPrefix: 'media',
      })

      const uploadData = {
        id: 1,
        filename: 'file.png',
        mimeType: 'image/png',
        variants: { thumbnail: { filename: 'thumb.png' } },
        prefix: newPrefix,
      }

      await hook({
        data: uploadData,
        doc: isSelected ? { id: 1 } : uploadData,
        select: isSelected ? {} : undefined,
        previousDoc: {
          id: 1,
          filename: 'file.png',
          mimeType: 'image/png',
          variants: { thumbnail: { filename: 'thumb.png' } },
          prefix: oldPrefix,
        },
        operation: 'update',
        req: {
          context: {},
          file: { data: Buffer.from('file'), size: 4 },
          payload: { logger: { error: vi.fn() } },
        },
      } as never)

      expect(handleDelete).toHaveBeenCalledTimes(shouldDelete ? 2 : 0)
      if (shouldDelete) {
        expect(handleDelete).toHaveBeenCalledWith(
          expect.objectContaining({
            doc: expect.objectContaining({ prefix: oldPrefix }),
            filename: 'file.png',
          }),
        )
      }
    },
  )
})

describe('metadata persistence uploadEdits isolation', () => {
  it('should clear req.query.uploadEdits during the nested metadata update and restore it afterward', async () => {
    let queryDuringUpdate: Record<string, unknown> | undefined
    const update = vi.fn(async ({ req }: { req: { query?: Record<string, unknown> } }) => {
      queryDuringUpdate = req.query ? { ...req.query } : undefined
      return { id: 1, url: 'https://cdn.example.com/file.png' }
    })

    const hook = getAfterChangeHook({
      adapter: {
        handleDelete: vi.fn(),
        handleUpload: vi.fn(async () => ({ url: 'https://cdn.example.com/file.png' })),
      } as never,
      collection: { slug: 'media' } as never,
      collectionPrefix: 'media',
    })

    const originalQuery = {
      depth: '0',
      uploadEdits: { crop: { height: 100, unit: '%', width: 100, x: 0, y: 0 } },
    }
    const req = {
      context: {} as Record<string, unknown>,
      file: { data: Buffer.from('file'), size: 4 },
      payload: { logger: { error: vi.fn() }, update },
      query: originalQuery,
    }

    await hook({
      data: { id: 1, filename: 'file.png', mimeType: 'image/png' },
      doc: { id: 1, filename: 'file.png', mimeType: 'image/png' },
      operation: 'update',
      req,
    } as never)

    expect(update).toHaveBeenCalledTimes(1)
    expect(queryDuringUpdate).toEqual({ depth: '0' })
    expect(req.query).toBe(originalQuery)
    expect(req.context.skipCloudStorage).toBeUndefined()
  })

  it('should restore req.query and clear skipCloudStorage even when the nested update throws', async () => {
    const updateError = new Error('persist failed')
    const update = vi.fn(async () => {
      throw updateError
    })

    const hook = getAfterChangeHook({
      adapter: {
        handleDelete: vi.fn(),
        handleUpload: vi.fn(async () => ({ url: 'https://cdn.example.com/file.png' })),
      } as never,
      collection: { slug: 'media' } as never,
      collectionPrefix: 'media',
    })

    const originalQuery = {
      uploadEdits: { crop: { height: 50, unit: '%', width: 50, x: 10, y: 10 } },
    }
    const req = {
      context: {} as Record<string, unknown>,
      file: { data: Buffer.from('file'), size: 4 },
      payload: { logger: { error: vi.fn() }, update },
      query: originalQuery,
    }

    await expect(
      hook({
        data: { id: 1, filename: 'file.png', mimeType: 'image/png' },
        doc: { id: 1, filename: 'file.png', mimeType: 'image/png' },
        operation: 'update',
        req,
      } as never),
    ).rejects.toThrow('persist failed')

    expect(req.query).toBe(originalQuery)
    expect(req.context.skipCloudStorage).toBeUndefined()
  })
})
