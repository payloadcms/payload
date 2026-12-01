import fs from 'fs/promises'
import path from 'path'
import { fileURLToPath } from 'url'
import { describe, expect, it, vi } from 'vitest'

import type { CloudflareMediaBinding, CloudflareMediaOutputOptions } from './index.js'

import { createCountingSource } from '../__tests__/createCountingSource.js'
import { VideoFrameError } from '../VideoFrameError.js'
import { cloudflareMediaEngine } from './index.js'

const dirname = path.dirname(fileURLToPath(import.meta.url))
const videoPath = path.resolve(
  dirname,
  '../../../../test/uploads/christmas-mariachi-in-guadalajara.mp4',
)

const neverAborted = new AbortController().signal
const jpegBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0])

/** A binding with the shape of Cloudflare's `MediaBinding`, which records what it gets. */
const createBinding = ({ outputError }: { outputError?: Error } = {}) => {
  const calls: {
    inputBytes?: number
    output?: CloudflareMediaOutputOptions
    transform?: unknown
  } = {}

  const output = (options: CloudflareMediaOutputOptions) => {
    calls.output = options

    return {
      response: async () => {
        if (outputError) {
          throw outputError
        }

        return new Response(jpegBytes, { headers: { 'Content-Type': 'image/jpeg' } })
      },
    }
  }

  const binding: CloudflareMediaBinding = {
    input: vi.fn((stream: ReadableStream<Uint8Array>) => {
      const counted = new Response(stream).arrayBuffer().then((buffer) => {
        calls.inputBytes = buffer.byteLength
      })

      return {
        output: (options: CloudflareMediaOutputOptions) => ({
          response: async () => {
            await counted
            return output(options).response()
          },
        }),
        transform: (transform: unknown) => {
          calls.transform = transform

          return {
            output: (options: CloudflareMediaOutputOptions) => ({
              response: async () => {
                await counted
                return output(options).response()
              },
            }),
          }
        },
      }
    }),
  }

  return { binding, calls }
}

const mp4Box = (type: string, body: Uint8Array): Uint8Array => {
  const box = new Uint8Array(8 + body.byteLength)
  const view = new DataView(box.buffer)

  view.setUint32(0, box.byteLength)
  box.set(new TextEncoder().encode(type), 4)
  box.set(body, 8)

  return box
}

const concat = (...parts: Uint8Array[]): Uint8Array => {
  const result = new Uint8Array(parts.reduce((total, part) => total + part.byteLength, 0))
  let offset = 0

  for (const part of parts) {
    result.set(part, offset)
    offset += part.byteLength
  }

  return result
}

describe('cloudflareMediaEngine', () => {
  describe('probe', () => {
    it('should read the duration from the index at the end of an MP4 with a few small reads', async () => {
      const bytes = new Uint8Array(await fs.readFile(videoPath))
      const { reads, source } = createCountingSource({
        bytes,
        filename: 'clip.mp4',
        mimeType: 'video/mp4',
      })

      const probe = await cloudflareMediaEngine({ binding: createBinding().binding }).probe({
        signal: neverAborted,
        source,
      })

      expect(probe.durationInSeconds).toBeCloseTo(6.229, 2)
      expect(reads.bytes).toBeLessThan(1024)
    })

    it('should read 64-bit box sizes and a version 1 movie header', async () => {
      // A media data box with a 64-bit size: size field 1, then the real size after the type.
      const mdatPayload = new Uint8Array(32)
      const mdat = new Uint8Array(16 + mdatPayload.byteLength)
      const mdatView = new DataView(mdat.buffer)

      mdatView.setUint32(0, 1)
      mdat.set(new TextEncoder().encode('mdat'), 4)
      mdatView.setBigUint64(8, BigInt(mdat.byteLength))

      // Version 1 movie header: version and flags, creation and change times (8 bytes each),
      // timescale, then duration (8 bytes).
      const mvhdBody = new Uint8Array(32)
      const mvhdView = new DataView(mvhdBody.buffer)

      mvhdView.setUint8(0, 1)
      mvhdView.setUint32(20, 1000)
      mvhdView.setBigUint64(24, 12_500n)

      const bytes = concat(
        mp4Box('ftyp', new TextEncoder().encode('isom')),
        mdat,
        mp4Box('moov', mp4Box('mvhd', mvhdBody)),
      )

      const probe = await cloudflareMediaEngine({ binding: createBinding().binding }).probe({
        signal: neverAborted,
        source: createCountingSource({ bytes, filename: 'clip.mp4', mimeType: 'video/mp4' }).source,
      })

      expect(probe).toEqual({ durationInSeconds: 12.5 })
    })

    it('should give no duration for a file that is not an MP4', async () => {
      const probe = await cloudflareMediaEngine({ binding: createBinding().binding }).probe({
        signal: neverAborted,
        source: createCountingSource({
          bytes: new TextEncoder().encode('not a video at all'),
          filename: 'clip.webm',
          mimeType: 'video/webm',
        }).source,
      })

      expect(probe).toEqual({})
    })
  })

  describe('extractFrame', () => {
    const createSource = () =>
      createCountingSource({
        bytes: new Uint8Array(1000),
        filename: 'clip.mp4',
        mimeType: 'video/mp4',
      }).source

    it('should send the whole video to the binding and return the frame as a JPEG', async () => {
      const { binding, calls } = createBinding()

      const file = await cloudflareMediaEngine({ binding }).extractFrame({
        atSecond: 3.7,
        signal: neverAborted,
        source: createSource(),
      })

      expect(calls.inputBytes).toBe(1000)
      expect(calls.transform).toBeUndefined()
      // The binding takes whole seconds ('2s'). Rounding down keeps the frame at or before the time.
      expect(calls.output).toEqual({ format: 'jpg', mode: 'frame', time: '3s' })
      expect(file.name).toBe('clip.jpg')
      expect(file.type).toBe('image/jpeg')
      expect(new Uint8Array(await file.arrayBuffer())).toEqual(jpegBytes)
    })

    it('should scale the frame down to the width, and never up', async () => {
      const { binding, calls } = createBinding()

      await cloudflareMediaEngine({ binding }).extractFrame({
        atSecond: 0,
        signal: neverAborted,
        source: createSource(),
        width: 320,
      })

      expect(calls.transform).toEqual({ fit: 'scale-down', width: 320 })
    })

    it('should reject a width the binding does not support', async () => {
      await expect(
        cloudflareMediaEngine({ binding: createBinding().binding }).extractFrame({
          atSecond: 0,
          signal: neverAborted,
          source: createSource(),
          width: 4000,
        }),
      ).rejects.toThrow(/width.*2000/)
    })

    it('should get the binding from a function', async () => {
      const { binding, calls } = createBinding()

      await cloudflareMediaEngine({ binding: async () => binding }).extractFrame({
        atSecond: 1,
        signal: neverAborted,
        source: createSource(),
      })

      expect(calls.output).toMatchObject({ time: '1s' })
    })

    it('should not send a video larger than the binding accepts', async () => {
      const { binding } = createBinding()

      const result = cloudflareMediaEngine({ binding }).extractFrame({
        atSecond: 1,
        signal: neverAborted,
        source: { ...createSource(), sizeInBytes: 101 * 1024 * 1024 },
      })

      await expect(result).rejects.toBeInstanceOf(VideoFrameError)
      expect(binding.input).not.toHaveBeenCalled()
    })

    it('should treat a media error from the binding as a video it cannot read', async () => {
      const mediaError = Object.assign(new Error('unsupported codec'), { code: 9402 })

      await expect(
        cloudflareMediaEngine({
          binding: createBinding({ outputError: mediaError }).binding,
        }).extractFrame({ atSecond: 1, signal: neverAborted, source: createSource() }),
      ).rejects.toBeInstanceOf(VideoFrameError)
    })

    it('should fail on any other error', async () => {
      const result = cloudflareMediaEngine({
        binding: createBinding({ outputError: new Error('network down') }).binding,
      }).extractFrame({ atSecond: 1, signal: neverAborted, source: createSource() })

      await expect(result).rejects.toThrow('network down')
      await expect(result).rejects.not.toBeInstanceOf(VideoFrameError)
    })
  })
})
