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
    { mimeTypes: undefined, isAllowed: true },
    { mimeTypes: ['application/xml'], isAllowed: true },
    { mimeTypes: ['image/png'], isAllowed: false },
  ])(
    'should apply the configured type list to stylesheet content with allowed=$isAllowed',
    async ({ mimeTypes, isAllowed }) => {
      const fileContent = Buffer.from('<document><title>Reference</title></document>')
      const result = checkFileRestrictions({
        collection: {
          slug: 'media',
          upload: { mimeTypes, staticDir: '/tmp' },
        } as any,
        file: {
          data: fileContent,
          mimetype: 'text/xsl',
          name: 'reference.xsl',
          size: fileContent.length,
        },
        req: createReq(),
      })

      if (isAllowed) {
        await expect(result).resolves.toEqual({
          ext: 'xml',
          mime: 'application/xml',
        })
      } else {
        await expect(result).rejects.toMatchObject({
          data: {
            errors: [{ message: 'Invalid MIME type: application/xml.', path: 'file' }],
          },
        })
      }
    },
  )

  it('accepts a valid header-only ISO base media upload', async () => {
    const fullSize = 2 * 1024 * 1024
    const fileTypeBox = Buffer.alloc(24)
    fileTypeBox.writeUInt32BE(fileTypeBox.length)
    fileTypeBox.write('ftyp', 4, 4, 'latin1')
    fileTypeBox.write('avif', 8, 4, 'latin1')
    const mediaDataHeader = Buffer.alloc(8)
    mediaDataHeader.writeUInt32BE(fullSize - fileTypeBox.length)
    mediaDataHeader.write('mdat', 4, 4, 'latin1')
    const fileHeader = Buffer.concat([fileTypeBox, mediaDataHeader])

    await expect(
      checkFileRestrictions({
        collection: {
          slug: 'media',
          upload: { disableLocalStorage: true, staticDir: '/tmp' },
        } as any,
        file: {
          data: fileHeader,
          mimetype: 'image/avif',
          name: 'reference.avif',
          size: fullSize,
        },
        req: createReq(),
      }),
    ).resolves.toEqual({ ext: 'avif', mime: 'image/avif' })
  })

  it.each([
    { allowRestrictedFileTypes: false, policy: 'enabled' },
    { allowRestrictedFileTypes: true, policy: 'disabled' },
  ])(
    'rejects malformed ISO base media box boundaries with type checks $policy',
    async ({ allowRestrictedFileTypes }) => {
      const fileContent = Buffer.concat([
        Buffer.alloc(4),
        Buffer.from('ftypavif'),
        Buffer.from(
          '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"><rect width="1" height="1"/></svg>',
        ),
      ])

      await expect(
        checkFileRestrictions({
          collection: {
            slug: 'media',
            upload: {
              allowRestrictedFileTypes,
              mimeTypes: ['image/avif'],
              staticDir: '/tmp',
            },
          } as any,
          file: {
            data: fileContent,
            mimetype: 'image/avif',
            name: 'reference.avif',
            size: fileContent.length,
          },
          req: createReq(),
        }),
      ).rejects.toMatchObject({
        data: {
          errors: [
            {
              message: 'Invalid or corrupted ISO base media file.',
              path: 'file',
            },
          ],
        },
      })
    },
  )

  it('applies configured MIME types when restricted file types are allowed', async () => {
    const fileContent = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGMAAQAABQABDQottAAAAABJRU5ErkJggg==',
      'base64',
    )

    await expect(
      checkFileRestrictions({
        collection: {
          slug: 'media',
          upload: {
            allowRestrictedFileTypes: true,
            mimeTypes: ['image/jpeg'],
            staticDir: '/tmp',
          },
        } as any,
        file: {
          data: fileContent,
          mimetype: 'image/png',
          name: 'reference.png',
          size: fileContent.length,
        },
        req: createReq(),
      }),
    ).rejects.toMatchObject({
      data: {
        errors: [{ message: 'Invalid MIME type: image/png.', path: 'file' }],
      },
    })
  })

  it('applies SVG safety checks when restricted file types are allowed', async () => {
    const fileContent = Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg"><script>void 0</script></svg>',
    )

    await expect(
      checkFileRestrictions({
        collection: {
          slug: 'media',
          upload: { allowRestrictedFileTypes: true, staticDir: '/tmp' },
        } as any,
        file: {
          data: fileContent,
          mimetype: 'image/svg+xml',
          name: 'reference.svg',
          size: fileContent.length,
        },
        req: createReq(),
      }),
    ).rejects.toMatchObject({
      data: {
        errors: [
          {
            message: 'SVG file contains potentially harmful content.',
            path: 'file',
          },
        ],
      },
    })
  })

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

  it('accepts an audio-only WebM whose segment size is unknown', async () => {
    const fileContent = Buffer.from(await readFixture('tone.webm'))
    const segment = fileContent.indexOf(Buffer.from([0x18, 0x53, 0x80, 0x67]))
    fileContent.set([0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff], segment + 4)

    await expect(
      checkFileRestrictions({
        collection: {
          slug: 'media',
          upload: { mimeTypes: ['audio/*'], staticDir: '/tmp' },
        } as any,
        file: {
          data: fileContent,
          mimetype: 'audio/webm',
          name: 'tone.webm',
          size: fileContent.length,
        },
        req: createReq(),
      }),
    ).resolves.toEqual({ ext: 'webm', mime: 'audio/webm' })
  })

  it('accepts an audio-only WebM with more clusters than the metadata element limit', async () => {
    const fileContent = Buffer.from(await readFixture('tone.webm'))
    const segment = fileContent.indexOf(Buffer.from([0x18, 0x53, 0x80, 0x67]))
    fileContent.set([0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff], segment + 4)
    const cluster = Buffer.from([0x1f, 0x43, 0xb6, 0x75, 0x81, 0x00])
    const manyClusters = Buffer.concat([
      fileContent,
      ...Array.from({ length: 10_050 }, () => cluster),
    ])

    await expect(
      checkFileRestrictions({
        collection: {
          slug: 'media',
          upload: { mimeTypes: ['audio/*'], staticDir: '/tmp' },
        } as any,
        file: {
          data: manyClusters,
          mimetype: 'audio/webm',
          name: 'tone.webm',
          size: manyClusters.length,
        },
        req: createReq(),
      }),
    ).resolves.toEqual({ ext: 'webm', mime: 'audio/webm' })
  })

  it('lets a declared video MP4 through the metadata check when audio uploads are allowed', async () => {
    await expect(
      checkFileRestrictions({
        checkFileContents: false,
        collection: {
          slug: 'media',
          upload: { mimeTypes: ['audio/*'], staticDir: '/tmp' },
        } as any,
        file: {
          data: Buffer.alloc(0),
          mimetype: 'video/mp4',
          name: 'tone.mp4',
          size: 12,
        },
        req: createReq(),
      }),
    ).resolves.toBeUndefined()
  })

  it('accepts an audio-only MP4 read from a temp file', async () => {
    const fileContent = await readFixture('tone.mp4')
    const tempFilePath = path.join(os.tmpdir(), `payload-audio-only-${Date.now()}.mp4`)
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
      data: {
        errors: [{ message: `Invalid MIME type: ${detected}.`, path: 'file' }],
      },
    })
  })
})
