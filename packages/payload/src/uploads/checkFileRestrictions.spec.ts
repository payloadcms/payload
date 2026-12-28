import type { PayloadRequest } from '../types/index.js'

import fs from 'fs/promises'
import os from 'os'
import path from 'path'
import { fileURLToPath } from 'url'
import { describe, expect, it, vi } from 'vitest'

import { checkFileRestrictions } from './checkFileRestrictions.js'

const fixturesDir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures')

const readFixture = (name: string) => fs.readFile(path.join(fixturesDir, name))

describe('checkFileRestrictions', () => {
  const createReq = () =>
    ({
      payload: {
        logger: { error: vi.fn(), warn: vi.fn() },
      },
    }) as unknown as PayloadRequest

  it.each([
    { expected: { ext: 'mp4', mime: 'audio/mp4' }, name: 'tone.mp4' },
    { expected: { ext: 'webm', mime: 'audio/webm' }, name: 'tone.webm' },
    { expected: { ext: 'm4a', mime: 'audio/x-m4a' }, name: 'tone.m4a' },
  ])('accepts audio-only $name when audio uploads are allowed', async ({ expected, name }) => {
    const fileContent = await readFixture(name)

    await expect(
      checkFileRestrictions({
        collection: {
          slug: 'media',
          upload: { mimeTypes: ['audio/*'], staticDir: '/tmp' },
        } as any,
        file: {
          data: fileContent,
          mimetype: expected.mime,
          name,
          size: fileContent.length,
        },
        req: createReq(),
      }),
    ).resolves.toEqual(expected)
  })

  it('accepts an audio-only MP4 read from a temp file', async () => {
    const fileContent = await readFixture('tone.mp4')
    const tempFilePath = path.join(os.tmpdir(), `payload-audio-only-3x-${Date.now()}.mp4`)
    await fs.writeFile(tempFilePath, fileContent)

    try {
      await expect(
        checkFileRestrictions({
          collection: {
            slug: 'media',
            upload: { mimeTypes: ['audio/*'], staticDir: '/tmp' },
          } as any,
          file: {
            data: Buffer.alloc(0),
            mimetype: 'audio/mp4',
            name: 'tone.mp4',
            size: fileContent.length,
            tempFilePath,
          },
          req: createReq(),
        }),
      ).resolves.toEqual({ ext: 'mp4', mime: 'audio/mp4' })
    } finally {
      await fs.rm(tempFilePath, { force: true })
    }
  })

  it.each([
    { detected: 'video/mp4', name: 'video.mp4' },
    { detected: 'video/webm', name: 'video.webm' },
  ])('still rejects $name when only audio uploads are allowed', async ({ detected, name }) => {
    const fileContent = await readFixture(name)

    await expect(
      checkFileRestrictions({
        collection: {
          slug: 'media',
          upload: { mimeTypes: ['audio/*'], staticDir: '/tmp' },
        } as any,
        file: {
          data: fileContent,
          mimetype: detected,
          name,
          size: fileContent.length,
        },
        req: createReq(),
      }),
    ).rejects.toMatchObject({
      data: { errors: [{ message: `Invalid MIME type: ${detected}.`, path: 'file' }] },
    })
  })
})
