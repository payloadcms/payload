import { describe, expect, it, vi } from 'vitest'

import { getAfterChangeHook } from './afterChange.js'
import { getPreserveFileDataHook } from './preserveFileData.js'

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

describe('preserved file data (#20326)', () => {
  const makeHandleUpload = () => vi.fn().mockResolvedValue(undefined)

  const makeReq = (file?: { data: Buffer; size: number }) =>
    ({
      context: {},
      file,
      payload: { logger: { error: vi.fn() }, update: vi.fn() },
    }) as never

  const runPreserve = (
    req: never,
    data: Record<string, unknown>,
    originalDoc?: Record<string, unknown>,
  ) =>
    getPreserveFileDataHook()({
      collection: { slug: 'media' },
      data,
      operation: data.id ? 'update' : 'create',
      originalDoc,
      req,
    } as never)

  const runAfterChange = async (
    req: never,
    handleUpload: ReturnType<typeof makeHandleUpload>,
    docData: Record<string, unknown>,
    operation: 'create' | 'update' = 'update',
  ) => {
    const hook = getAfterChangeHook({
      adapter: { handleUpload, handleDelete: vi.fn() } as never,
      collection: { slug: 'media' } as never,
    })
    return hook({
      data: docData,
      doc: docData,
      operation,
      previousDoc: undefined,
      req,
    } as never)
  }

  const uploaded = (handleUpload: ReturnType<typeof makeHandleUpload>) =>
    handleUpload.mock.calls.map(([args]) => ({
      buffer: (args.file.buffer as Buffer).toString(),
      filename: args.file.filename,
    }))

  const textFile = (text: string) => ({ data: Buffer.from(text), size: text.length })
  const docA = { id: 1, filename: 'a.txt', mimeType: 'text/plain' }
  const docB = { id: 2, filename: 'b.txt', mimeType: 'text/plain' }

  it('does not re-upload the first file on a later data-only update of another document', async () => {
    const handleUpload = makeHandleUpload()
    const req = makeReq(textFile('A BYTES')) as never

    runPreserve(req, docA)
    await runAfterChange(req, handleUpload, docA, 'create')
    expect(uploaded(handleUpload)).toEqual([{ buffer: 'A BYTES', filename: 'a.txt' }])
    expect(
      (req as never as { context: Record<string, unknown> }).context._payloadCloudStorage,
    ).toBeUndefined()

    ;(req as never as { file?: unknown }).file = undefined
    await runAfterChange(req, handleUpload, docB)

    expect(uploaded(handleUpload)).toEqual([{ buffer: 'A BYTES', filename: 'a.txt' }])
  })

  it('does not re-upload the same document on a later data-only save', async () => {
    const handleUpload = makeHandleUpload()
    const req = makeReq(textFile('A BYTES')) as never

    runPreserve(req, docA)
    await runAfterChange(req, handleUpload, docA, 'create')

    ;(req as never as { file?: unknown }).file = undefined
    await runAfterChange(req, handleUpload, docA)

    expect(uploaded(handleUpload)).toEqual([{ buffer: 'A BYTES', filename: 'a.txt' }])
    expect((req as never as { payload: { update: unknown } }).payload.update).not.toHaveBeenCalled()
  })

  it('drops the preserved file on the managed cloud storage path', async () => {
    const handleUpload = makeHandleUpload()
    const req = makeReq(textFile('A BYTES')) as never
    const context = (req as never as { context: Record<string, unknown> }).context

    runPreserve(req, docA)
    context._payloadManagedCloudStorage = true
    context._payloadManagedCloudMetadata = {}
    await runAfterChange(req, handleUpload, docA, 'create')

    expect(context._payloadCloudStorage).toBeUndefined()

    delete context._payloadManagedCloudStorage
    delete context._payloadManagedCloudMetadata
    ;(req as never as { file?: unknown }).file = undefined
    await runAfterChange(req, handleUpload, docB)

    expect(handleUpload).not.toHaveBeenCalled()
  })

  it('still uploads the preserved file for its own document after req.file is cleared', async () => {
    const handleUpload = makeHandleUpload()
    const req = makeReq(textFile('A BYTES')) as never

    runPreserve(req, docA)
    ;(req as never as { file?: unknown }).file = undefined
    await runAfterChange(req, handleUpload, docA, 'create')

    expect(uploaded(handleUpload)).toEqual([{ buffer: 'A BYTES', filename: 'a.txt' }])
  })

  it('does not consume the preserved file for another document written in between', async () => {
    const handleUpload = makeHandleUpload()
    const req = makeReq(textFile('A BYTES')) as never

    runPreserve(req, docA)
    ;(req as never as { file?: unknown }).file = undefined
    await runAfterChange(req, handleUpload, docB)
    expect(handleUpload).not.toHaveBeenCalled()

    await runAfterChange(req, handleUpload, docA, 'create')
    expect(uploaded(handleUpload)).toEqual([{ buffer: 'A BYTES', filename: 'a.txt' }])
  })

  it('still uploads the preserved file when a field hook rewrites the filename', async () => {
    const handleUpload = makeHandleUpload()
    const req = makeReq(textFile('A BYTES')) as never

    runPreserve(req, docA)
    ;(req as never as { file?: unknown }).file = undefined
    await runAfterChange(req, handleUpload, { ...docA, filename: 'renamed.txt' }, 'create')

    expect(uploaded(handleUpload)).toEqual([{ buffer: 'A BYTES', filename: 'renamed.txt' }])
  })

  it('uses the original document id when the update body id differs', async () => {
    const handleUpload = makeHandleUpload()
    const req = makeReq(textFile('A BYTES')) as never

    runPreserve(req, { ...docA, id: 2 }, docA)
    ;(req as never as { file?: unknown }).file = undefined
    await runAfterChange(req, handleUpload, docA)

    expect(uploaded(handleUpload)).toEqual([{ buffer: 'A BYTES', filename: 'a.txt' }])
  })

  it('preserves the next upload once the previous one is done', async () => {
    const handleUpload = makeHandleUpload()
    const req = makeReq(textFile('A BYTES')) as never

    runPreserve(req, docA)
    await runAfterChange(req, handleUpload, docA, 'create')

    ;(req as never as { file?: unknown }).file = textFile('B BYTES')
    runPreserve(req, docB)
    ;(req as never as { file?: unknown }).file = undefined
    await runAfterChange(req, handleUpload, docB)

    expect(uploaded(handleUpload)).toEqual([
      { buffer: 'A BYTES', filename: 'a.txt' },
      { buffer: 'B BYTES', filename: 'b.txt' },
    ])
  })
})
