import type { PayloadRequest } from '../types/index.js'

import fs from 'fs/promises'
import os from 'os'
import path from 'path'
import { fileURLToPath } from 'url'
import { describe, expect, it, vi } from 'vitest'

import { audioMimeForAudioOnlyContainer } from './audioOnlyContainer.js'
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
        collection: { slug: 'media', upload: { mimeTypes, staticDir: '/tmp' } } as any,
        file: {
          data: fileContent,
          mimetype: 'text/xsl',
          name: 'reference.xsl',
          size: fileContent.length,
        },
        req: createReq(),
      })

      if (isAllowed) {
        await expect(result).resolves.toEqual({ ext: 'xml', mime: 'application/xml' })
      } else {
        await expect(result).rejects.toMatchObject({
          data: { errors: [{ message: 'Invalid MIME type: application/xml.', path: 'file' }] },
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
            upload: { allowRestrictedFileTypes, mimeTypes: ['image/avif'], staticDir: '/tmp' },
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
          errors: [{ message: 'Invalid or corrupted ISO base media file.', path: 'file' }],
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
      data: { errors: [{ message: 'Invalid MIME type: image/png.', path: 'file' }] },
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
        errors: [{ message: 'SVG file contains potentially harmful content.', path: 'file' }],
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
  const checkAudio = (
    data: Buffer,
    name: string,
    options: {
      mimeTypes?: string[]
      readUploadBytes?: (position: number, length: number) => Promise<Buffer>
    } = {},
  ) =>
    checkFileRestrictions({
      collection: {
        slug: 'media',
        upload: { mimeTypes: options.mimeTypes ?? ['audio/*'], staticDir: '/tmp' },
      } as any,
      file: {
        data,
        mimetype: name.endsWith('.webm') ? 'video/webm' : 'video/mp4',
        name,
        size: data.length,
      },
      readUploadBytes: options.readUploadBytes,
      req: createReq(),
    })

  const box = (type: string, ...children: Buffer[]) => {
    const payload = Buffer.concat(children)
    const header = Buffer.alloc(8)
    header.writeUInt32BE(payload.length + 8)
    header.write(type, 4, 'latin1')
    return Buffer.concat([header, payload])
  }

  const appendToMovie = async (extra: Buffer) => {
    const data = Buffer.from(await readFixture('tone.mp4'))
    const movie = data.indexOf('moov') - 4
    data.writeUInt32BE(data.readUInt32BE(movie) + extra.length, movie)
    return Buffer.concat([data, extra])
  }

  it('rejects an MP4 whose audio track has no sample table', async () => {
    const handler = Buffer.alloc(24)
    handler.write('soun', 8, 'latin1')
    const data = await appendToMovie(box('trak', box('mdia', box('hdlr', handler))))

    await expect(checkAudio(data, 'tone.mp4')).rejects.toMatchObject({
      data: { errors: [{ message: 'Invalid MIME type: video/mp4.' }] },
    })
  })

  it('rejects an MP4 with a track that has no handler', async () => {
    const data = await appendToMovie(box('trak', box('mdia')))

    await expect(checkAudio(data, 'tone.mp4')).rejects.toMatchObject({
      data: { errors: [{ message: 'Invalid MIME type: video/mp4.' }] },
    })
  })

  it('rejects an MP4 whose sound handler is outside a track', async () => {
    const data = Buffer.from(await readFixture('tone.mp4'))
    const handler = data.indexOf('hdlr') - 4
    const handlerBox = Buffer.from(data.subarray(handler, handler + data.readUInt32BE(handler)))
    data.write('free', handler + 4, 'latin1')
    const movie = data.indexOf('moov') - 4
    data.writeUInt32BE(data.readUInt32BE(movie) + handlerBox.length, movie)

    await expect(checkAudio(Buffer.concat([data, handlerBox]), 'tone.mp4')).rejects.toMatchObject({
      data: { errors: [{ message: 'Invalid MIME type: video/mp4.' }] },
    })
  })

  const webmWithUnknownCluster = async (following: Buffer = Buffer.alloc(0)) => {
    const data = Buffer.from(await readFixture('tone.webm'))
    const segment = data.indexOf(Buffer.from([0x18, 0x53, 0x80, 0x67]))
    data.set([0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff], segment + 4)
    const cluster = data.indexOf(Buffer.from([0x1f, 0x43, 0xb6, 0x75]))
    // The fixture stores the Cluster size in two bytes.
    data.set([0x7f, 0xff], cluster + 4)
    const cues = data.indexOf(Buffer.from([0x1c, 0x53, 0xbb, 0x6b]), cluster)
    return Buffer.concat([data.subarray(0, cues), following])
  }

  const webmTracks = (trackType: number) =>
    Buffer.from([0x16, 0x54, 0xae, 0x6b, 0x85, 0xae, 0x83, 0x83, 0x81, trackType])

  it('accepts an audio-only WebM with an unknown-size cluster', async () => {
    const data = await webmWithUnknownCluster()

    await expect(checkAudio(data, 'tone.webm')).resolves.toEqual({
      ext: 'webm',
      mime: 'audio/webm',
    })
  })

  it.each([
    { description: 'a video track after an unknown-size cluster', following: webmTracks(1) },
    {
      description: 'a track without a track type',
      following: Buffer.from([0x16, 0x54, 0xae, 0x6b, 0x82, 0xae, 0x80]),
    },
    {
      description: 'an audio track type outside a track',
      following: Buffer.from([0x83, 0x81, 0x02]),
    },
    { description: 'a truncated cluster element', following: Buffer.from([0xa3, 0x85, 0x00]) },
  ])('rejects a WebM with $description', async ({ following }) => {
    const data = await webmWithUnknownCluster(following)

    await expect(checkAudio(data, 'tone.webm')).rejects.toMatchObject({
      data: { errors: [{ message: 'Invalid MIME type: video/webm.' }] },
    })
  })

  it('rejects a WebM whose only audio track type is outside a track', async () => {
    const data = Buffer.from(await readFixture('tone.webm'))
    const tracks = data.indexOf(Buffer.from([0x16, 0x54, 0xae, 0x6b]))
    const segment = data.indexOf(Buffer.from([0x18, 0x53, 0x80, 0x67]))
    data.set([0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff], segment + 4)

    await expect(
      checkAudio(
        Buffer.concat([data.subarray(0, tracks), Buffer.from([0x83, 0x81, 0x02])]),
        'tone.webm',
      ),
    ).rejects.toMatchObject({
      data: { errors: [{ message: 'Invalid MIME type: video/webm.' }] },
    })
  })

  it.each([
    { allowed: false, mimeTypes: ['audio/mpeg'], mimetype: 'video/mp4' },
    { allowed: false, mimeTypes: ['audio/webm'], mimetype: 'video/mp4' },
    { allowed: false, mimeTypes: ['audio/mp4'], mimetype: 'video/webm' },
    { allowed: true, mimeTypes: ['audio/mp4'], mimetype: 'video/mp4' },
    { allowed: true, mimeTypes: ['audio/webm'], mimetype: 'video/webm' },
  ])(
    'defers the metadata check for $mimetype only when $mimeTypes allows its audio type',
    async ({ allowed, mimeTypes, mimetype }) => {
      const result = checkFileRestrictions({
        checkFileContents: false,
        collection: {
          slug: 'media',
          upload: { mimeTypes, staticDir: '/tmp' },
        } as any,
        file: {
          data: Buffer.alloc(0),
          mimetype,
          name: mimetype === 'video/mp4' ? 'tone.mp4' : 'tone.webm',
          size: 12,
        },
        req: createReq(),
      })

      if (allowed) {
        await expect(result).resolves.toBeUndefined()
      } else {
        await expect(result).rejects.toMatchObject({
          data: { errors: [{ message: `File type '${mimetype}' is not allowed.` }] },
        })
      }
    },
  )

  it.each([
    { detected: 'video/mp4', name: 'tone.mp4' },
    { detected: 'video/webm', name: 'tone.webm' },
  ])(
    'does not inspect $name tracks when its audio type is not allowed',
    async ({ detected, name }) => {
      const data = await readFixture(name)
      const readUploadBytes = vi.fn(async (position: number, length: number) =>
        data.subarray(position, position + length),
      )

      await expect(
        checkAudio(data, name, { mimeTypes: ['audio/mpeg'], readUploadBytes }),
      ).rejects.toMatchObject({
        data: { errors: [{ message: `Invalid MIME type: ${detected}.` }] },
      })
      expect(readUploadBytes).not.toHaveBeenCalled()
    },
  )

  it.each([
    { clusterSize: 8, maxReads: 50 },
    { clusterSize: 512, maxReads: 50 },
  ])(
    'reads a WebM temp file with many $clusterSize-byte clusters in buffered chunks',
    async ({ clusterSize, maxReads }) => {
      const cluster = Buffer.alloc(clusterSize)
      if (clusterSize === 8) {
        cluster.set([0x1f, 0x43, 0xb6, 0x75, 0x83, 0xe7, 0x81, 0x00])
      } else {
        cluster.set([0x1f, 0x43, 0xb6, 0x75])
        cluster.writeUInt16BE(0x4000 | (clusterSize - 6), 4)
        cluster.set([0xe7, 0x81, 0x00], 6)
      }
      const data = await webmWithUnknownCluster(
        Buffer.concat(Array.from({ length: 10_050 }, () => cluster)),
      )
      const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'payload-audio-only-'))
      const tempFilePath = path.join(directory, 'tone.webm')
      await fs.writeFile(tempFilePath, data)

      const originalOpen = fs.open
      let reads = 0
      const spy = vi.spyOn(fs, 'open').mockImplementation(async (...args) => {
        const handle = await originalOpen(...args)
        const originalRead = handle.read.bind(handle)
        handle.read = ((...readArgs: Parameters<typeof handle.read>) => {
          reads += 1
          return originalRead(...readArgs)
        }) as typeof handle.read
        return handle
      })

      try {
        await expect(
          audioMimeForAudioOnlyContainer({
            detectedExt: 'webm',
            detectedMime: 'video/webm',
            tempFilePath,
          }),
        ).resolves.toEqual({ ext: 'webm', mime: 'audio/webm' })
        expect(reads).toBeGreaterThan(0)
        expect(reads).toBeLessThan(maxReads)
      } finally {
        spy.mockRestore()
        await fs.rm(directory, { force: true, recursive: true })
      }
    },
  )

  it('stops reading a WebM temp file when widely spaced clusters exceed the read budget', async () => {
    const prefix = await webmWithUnknownCluster()
    const spacing = 1024 * 1024
    const clusterCount = 10_100
    const header = Buffer.alloc(8)
    header.set([0x1f, 0x43, 0xb6, 0x75])
    header.writeUInt32BE(0x10000000 | (spacing - 8), 4)
    const size = prefix.length + spacing * clusterCount
    let reads = 0

    const spy = vi.spyOn(fs, 'open').mockImplementation(
      async () =>
        ({
          close: async () => {},
          read: async (buffer: Buffer, offset: number, length: number, position: number) => {
            reads += 1
            const bytesRead = Math.max(0, Math.min(length, size - position))
            buffer.fill(0, offset, offset + bytesRead)
            const end = position + bytesRead
            if (position < prefix.length) {
              prefix.copy(buffer, offset, position, Math.min(end, prefix.length))
            }
            const first = Math.max(0, Math.floor((position - prefix.length) / spacing))
            for (let index = first; index < clusterCount; index++) {
              const start = prefix.length + index * spacing
              if (start >= end) {
                break
              }
              for (let byte = 0; byte < header.length; byte++) {
                if (start + byte >= position && start + byte < end) {
                  buffer[offset + start + byte - position] = header[byte]!
                }
              }
            }
            return { buffer, bytesRead }
          },
          stat: async () => ({ size }),
        }) as any,
    )

    try {
      await expect(
        audioMimeForAudioOnlyContainer({
          detectedExt: 'webm',
          detectedMime: 'video/webm',
          tempFilePath: '/tmp/payload-spaced-clusters.webm',
        }),
      ).resolves.toBeUndefined()
      expect(reads).toBe(10_000)
    } finally {
      spy.mockRestore()
    }
  })

  it.each([
    { accepted: true, handler: 'alis' },
    { accepted: false, handler: 'vide' },
  ])(
    'handles a $handler data handler inside minf, accepted=$accepted',
    async ({ accepted, handler }) => {
      const dataHandler = Buffer.alloc(24)
      dataHandler.write(handler, 8, 'latin1')
      const soundHandler = Buffer.alloc(24)
      soundHandler.write('soun', 8, 'latin1')
      const sampleEntry = Buffer.alloc(8)
      sampleEntry.writeUInt32BE(8)
      sampleEntry.write('mp4a', 4, 'latin1')
      const sampleDescription = Buffer.alloc(8)
      sampleDescription.writeUInt32BE(1, 4)
      const data = await appendToMovie(
        box(
          'trak',
          box('tkhd', Buffer.alloc(4)),
          box(
            'mdia',
            box('mdhd', Buffer.alloc(4)),
            box('hdlr', soundHandler),
            box(
              'minf',
              box('hdlr', dataHandler),
              box('stbl', box('stsd', sampleDescription, sampleEntry)),
            ),
          ),
        ),
      )

      const result = checkAudio(data, 'tone.mp4')
      if (accepted) {
        await expect(result).resolves.toEqual({ ext: 'mp4', mime: 'audio/mp4' })
      } else {
        await expect(result).rejects.toMatchObject({
          data: { errors: [{ message: 'Invalid MIME type: video/mp4.' }] },
        })
      }
    },
  )
  it('yields to other tasks while inspecting a WebM with many cluster elements', async () => {
    const voids = Buffer.alloc(20_000 * 2)
    for (let index = 0; index < voids.length; index += 2) {
      voids[index] = 0xec
      voids[index + 1] = 0x80
    }
    const data = await webmWithUnknownCluster(voids)
    let ranDuringInspection = false
    const timer = setImmediate(() => {
      ranDuringInspection = true
    })

    try {
      await expect(
        audioMimeForAudioOnlyContainer({
          data,
          detectedExt: 'webm',
          detectedMime: 'video/webm',
        }),
      ).resolves.toEqual({ ext: 'webm', mime: 'audio/webm' })
      expect(ranDuringInspection).toBe(true)
    } finally {
      clearImmediate(timer)
    }
  })
})
