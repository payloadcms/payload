import { describe, expect, it, vi } from 'vitest'

import { docWithFilenameExists } from './docWithFilenameExists.js'

const createReq = (hasPrefixField = true) => {
  const findOne = vi.fn(async () => null)
  const req = {
    payload: {
      collections: {
        media: {
          config: {
            fields: hasPrefixField ? [{ name: 'prefix', type: 'text' }] : [],
            upload: {},
          },
        },
      },
      db: { findOne },
    },
  } as never
  return { findOne, req }
}

describe('docWithFilenameExists', () => {
  it('scopes the lookup to the exact prefix', async () => {
    const { findOne, req } = createReq()

    await docWithFilenameExists({
      collectionSlug: 'media',
      filename: 'logo.png',
      path: '',
      prefix: 'media/site-b',
      req,
    })

    expect((findOne.mock.calls[0]![0] as any).where.and[1]).toEqual({
      prefix: { equals: 'media/site-b' },
    })
  })

  it('matches root documents stored with an empty, null, or absent prefix', async () => {
    const { findOne, req } = createReq()

    await docWithFilenameExists({
      collectionSlug: 'media',
      filename: 'logo.png',
      path: '',
      prefix: '',
      req,
    })

    expect((findOne.mock.calls[0]![0] as any).where.and[1]).toEqual({
      or: [{ prefix: { equals: '' } }, { prefix: { equals: null } }, { prefix: { exists: false } }],
    })
  })

  it('does not constrain the prefix when matchAnyPrefix is set', async () => {
    const { findOne, req } = createReq()

    await docWithFilenameExists({
      collectionSlug: 'media',
      filename: 'logo.png',
      matchAnyPrefix: true,
      path: '',
      prefix: 'media/site-b',
      req,
    })

    expect((findOne.mock.calls[0]![0] as any).where).toEqual({
      or: [{ filename: { equals: 'logo.png' } }, { 'original.filename': { equals: 'logo.png' } }],
    })
  })

  it('does not constrain the prefix when the collection has no prefix field', async () => {
    const { findOne, req } = createReq(false)

    await docWithFilenameExists({
      collectionSlug: 'media',
      filename: 'logo.png',
      path: '',
      prefix: 'media/site-b',
      req,
    })

    expect((findOne.mock.calls[0]![0] as any).where).toEqual({
      or: [{ filename: { equals: 'logo.png' } }, { 'original.filename': { equals: 'logo.png' } }],
    })
  })
})
