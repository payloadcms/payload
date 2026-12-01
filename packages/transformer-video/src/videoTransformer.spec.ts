import type { Config, FileSource, TransformVariantArgs } from 'payload'

import { describe, expect, it, vi } from 'vitest'

import type { VideoEngine, VideoProbe } from './types.js'

import { VideoFrameError } from './VideoFrameError.js'
import { posterVariantName, videoTransformer } from './videoTransformer.js'

const frame = new File([new Uint8Array([1, 2, 3])], 'frame.jpg', { type: 'image/jpeg' })

const createEngine = ({
  extractFrame = async () => frame,
  probe = async () => ({ durationInSeconds: 10 }),
}: {
  extractFrame?: VideoEngine['extractFrame']
  probe?: () => Promise<VideoProbe>
} = {}) => ({
  extractFrame: vi.fn(extractFrame),
  probe: vi.fn(probe),
})

const createHookArgs = (overrides: Partial<TransformVariantArgs> = {}): TransformVariantArgs =>
  ({
    collectionSlug: 'media',
    doc: {},
    options: { frameAt: '50%' },
    originalSource: {} as FileSource,
    req: { payload: { logger: { warn: vi.fn() } } },
    signal: new AbortController().signal,
    source: { filename: 'clip.mp4', mimeType: 'video/mp4' } as FileSource,
    variantName: posterVariantName,
    ...overrides,
  }) as unknown as TransformVariantArgs

const canTransformArgs = (collectionSlug: string) =>
  ({
    collectionSlug,
    doc: {},
    mimeType: 'video/mp4',
    operation: 'upload',
    originalDoc: {},
  }) as const

describe('videoTransformer', () => {
  it('should claim every video MIME type', () => {
    expect(
      videoTransformer({ collections: { media: {} }, engine: createEngine() }).mimeTypes,
    ).toEqual(['video/*'])
  })

  it('should register a poster variant on each configured collection', async () => {
    const transformer = videoTransformer({ collections: { media: {} }, engine: createEngine() })
    const config = {
      collections: [{ slug: 'media', fields: [], upload: true }],
      upload: { transformers: [transformer] },
    } as unknown as Config

    const registered = await transformer.init!(config)
    const media = registered.collections!.find((collection) => collection.slug === 'media')!
    const upload = media.upload as { variants?: { name: string }[] }

    expect(upload.variants?.map(({ name }) => name)).toEqual([posterVariantName])
  })

  it('should not transform a collection that is not configured', async () => {
    const transformer = videoTransformer({ collections: { media: {} }, engine: createEngine() })

    expect(await transformer.canTransform!(canTransformArgs('documents'))).toBe(false)
  })

  it('should take the middle frame at full size by default', async () => {
    const transformer = videoTransformer({ collections: { media: {} }, engine: createEngine() })

    expect(await transformer.canTransform!(canTransformArgs('media'))).toEqual({
      canTransform: true,
      options: { frameAt: '50%' },
    })
  })

  it('should use the options of the transformer, then of the collection', async () => {
    const transformer = videoTransformer({
      collections: { clips: { frameAt: 2, width: 320 }, media: {} },
      engine: createEngine(),
      frameAt: '10%',
      width: 640,
    })

    expect(await transformer.canTransform!(canTransformArgs('media'))).toMatchObject({
      options: { frameAt: '10%', width: 640 },
    })
    expect(await transformer.canTransform!(canTransformArgs('clips'))).toMatchObject({
      options: { frameAt: 2, width: 320 },
    })
  })

  it('should reject a frame time that is not seconds or a percentage from 0 to 100', () => {
    expect(() =>
      videoTransformer({ collections: { media: {} }, engine: createEngine(), frameAt: -1 }),
    ).toThrow(/frameAt/)
    expect(() =>
      videoTransformer({
        collections: { media: {} },
        engine: createEngine(),
        frameAt: '150%' as `${number}%`,
      }),
    ).toThrow(/frameAt/)
    expect(() =>
      videoTransformer({ collections: { media: { frameAt: Number.NaN } }, engine: createEngine() }),
    ).toThrow(/frameAt/)
  })

  it('should reject a width that is not a positive whole number', () => {
    expect(() =>
      videoTransformer({ collections: { media: {} }, engine: createEngine(), width: 0 }),
    ).toThrow(/width/)
    expect(() =>
      videoTransformer({ collections: { media: { width: 12.5 } }, engine: createEngine() }),
    ).toThrow(/collections\.media\.width/)
  })

  it('should resolve the frame time from the duration that the engine probes', async () => {
    const engine = createEngine({ probe: async () => ({ durationInSeconds: 6 }) })
    const transformer = videoTransformer({ collections: { media: {} }, engine })
    const args = createHookArgs({ options: { frameAt: '50%', width: 320 } })

    expect(await transformer.transformVariant!(args)).toEqual({ file: frame, status: 'complete' })
    expect(engine.probe).toHaveBeenCalledWith({ signal: args.signal, source: args.source })
    expect(engine.extractFrame).toHaveBeenCalledWith({
      atSecond: 3,
      signal: args.signal,
      source: args.source,
      width: 320,
    })
  })

  it('should skip the poster when the engine cannot read the video', async () => {
    const transformer = videoTransformer({
      collections: { media: {} },
      engine: createEngine({
        extractFrame: async () => {
          throw new VideoFrameError('cannot decode')
        },
      }),
    })

    expect(await transformer.transformVariant!(createHookArgs())).toEqual({ status: 'skip' })
  })

  it('should skip the poster when the engine cannot probe the video', async () => {
    const engine = createEngine({
      probe: async () => {
        throw new VideoFrameError('cannot probe')
      },
    })
    const transformer = videoTransformer({ collections: { media: {} }, engine })

    expect(await transformer.transformVariant!(createHookArgs())).toEqual({ status: 'skip' })
    expect(engine.extractFrame).not.toHaveBeenCalled()
  })

  it('should fail the upload on an unexpected engine error', async () => {
    const transformer = videoTransformer({
      collections: { media: {} },
      engine: createEngine({
        extractFrame: async () => {
          throw new Error('ffmpeg not found')
        },
      }),
    })

    await expect(transformer.transformVariant!(createHookArgs())).rejects.toThrow(
      'ffmpeg not found',
    )
  })
})
