/* oxlint-disable payload/no-relative-monorepo-imports -- These internals have no public export. */
import type { CollectionSlug, Payload, PayloadRequest } from 'payload'

import { readFileSync } from 'fs'
import { unlink } from 'fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createPayloadRequest } from 'payload'
import { expect } from 'vitest'

import { getUploadFileEntries } from '../../../packages/payload/src/uploads/fileVersioning/storedFiles.js'
import { createStoredFileSource } from '../../../packages/payload/src/uploads/storedObjects/createStoredFileSource.js'
import { test } from '../int/vitest.js'

const here = dirname(fileURLToPath(import.meta.url))
const sourcePath = resolve(here, '../../uploads/image.png')

const readAll = async (stream: ReadableStream<Uint8Array>): Promise<Buffer> =>
  Buffer.from(await new Response(stream).arrayBuffer())

const createUpload = async ({
  collection,
  payload,
}: {
  collection: CollectionSlug
  payload: Payload
}): Promise<Record<string, unknown>> =>
  // The slug is a parameter, so the create arguments cannot be typed for one collection.
  (await payload.create({
    collection,
    data: {},
    filePath: sourcePath,
    overrideAccess: true,
  } as unknown as Parameters<Payload['create']>[0])) as unknown as Record<string, unknown>

/**
 * Registers int tests proving that `createStoredFileSource` reads exact byte ranges of the
 * retained original through the collection's stored-object reader. The original keeps the
 * uploaded bytes, so the tests compare it with `test/uploads/image.png`.
 */
export function runStoredFileSourceTests({ collection }: { collection: CollectionSlug }): void {
  test.describe('stored file source', () => {
    /**
     * Uploads `image.png`, opens a source over its original, runs `fn`, and deletes the document,
     * so suites with `resetBetweenTests: false` keep no extra documents.
     */
    const withSource = async (
      { payload }: { payload: Payload },
      fn: (args: {
        config: Payload['collections'][CollectionSlug]['config']
        doc: Record<string, unknown>
        req: PayloadRequest
        source: Awaited<ReturnType<typeof createStoredFileSource>>
      }) => Promise<void>,
    ): Promise<void> => {
      const doc = await createUpload({ collection, payload })
      const req: PayloadRequest = await createPayloadRequest({ payload })
      const config = payload.collections[collection]!.config

      try {
        const source = await createStoredFileSource({
          collection: config,
          doc,
          req,
          role: { type: 'original' },
        })
        await fn({ config, doc, req, source })
      } finally {
        // The last test removes the stored object first, so the delete may not find it.
        await payload
          .delete({ id: doc.id as number | string, collection, overrideAccess: true })
          .catch(() => undefined)
      }
    }

    test('should read exact byte ranges of a stored file', async ({ payload }) => {
      const bytes = readFileSync(sourcePath)

      await withSource({ payload }, async ({ source }) => {
        expect(source).not.toBeNull()
        expect(source!.sizeInBytes).toBe(bytes.length)

        const middle = Math.floor(bytes.length / 2)
        const reads = [
          { numberOfBytes: 16, startByte: 0 },
          { numberOfBytes: 32, startByte: middle },
          { numberOfBytes: 8, startByte: bytes.length - 8 },
        ]

        for (const { numberOfBytes, startByte } of reads) {
          const read = await source!.readFileBytes({ numberOfBytes, startByte })
          expect(Buffer.from(read)).toEqual(bytes.subarray(startByte, startByte + numberOfBytes))
        }

        // A range past the end stops at the end of the file.
        const tail = await source!.readFileBytes({
          numberOfBytes: 100,
          startByte: bytes.length - 10,
        })
        expect(Buffer.from(tail)).toEqual(bytes.subarray(bytes.length - 10))
      })
    })

    test('should stream the whole file and a range', async ({ payload }) => {
      const bytes = readFileSync(sourcePath)

      await withSource({ payload }, async ({ source }) => {
        expect(await readAll(await source!.streamFile())).toEqual(bytes)
        expect(
          await readAll(await source!.streamFile({ numberOfBytes: 50, startByte: 100 })),
        ).toEqual(bytes.subarray(100, 150))
      })
    })

    test('should reject a read with an aborted signal', async ({ payload }) => {
      await withSource({ payload }, async ({ source }) => {
        const controller = new AbortController()
        controller.abort()

        await expect(
          source!.readFileBytes({ numberOfBytes: 16, signal: controller.signal, startByte: 0 }),
        ).rejects.toThrow()
        await expect(source!.streamFile({ signal: controller.signal })).rejects.toThrow()
      })
    })

    test('should return null when the stored object is gone', async ({ payload }) => {
      await withSource({ payload }, async ({ config, doc, req }) => {
        const [entry] = getUploadFileEntries({
          collection: config,
          doc,
          req,
          roles: [{ type: 'original' }],
        })

        if (entry?.status !== 'stored') {
          throw new Error('Expected a stored original')
        }

        if (config.upload.fileOperations) {
          await config.upload.fileOperations.delete({ key: entry.key, req })
        } else {
          await unlink(resolve(config.upload.staticDir!, entry.key))
        }

        expect(
          await createStoredFileSource({
            collection: config,
            doc,
            req,
            role: { type: 'original' },
          }),
        ).toBeNull()
      })
    })
  })
}
