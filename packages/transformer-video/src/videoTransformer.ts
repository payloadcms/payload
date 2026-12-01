import type { UploadTransformer } from 'payload'

import { registerUploadVariants } from 'payload'

import type {
  FrameAt,
  PosterOptions,
  VideoTransformerArgs,
  VideoTransformOptions,
} from './types.js'

import { isValidFrameAt, resolveFrameSecond } from './resolveFrameSecond.js'
import { VideoFrameError } from './VideoFrameError.js'

export const videoTransformerSlug = 'video'

/** The variant that holds one frame of each video upload. */
export const posterVariantName = 'poster'

const DEFAULT_FRAME_AT: FrameAt = '50%'

/**
 * Makes a `poster` variant for each video upload in the configured collections. The transformer
 * resolves the options and the frame time; the `engine` reads the video and takes the frame. The
 * main file is stored as uploaded. Uses only the public variants API.
 */
export const videoTransformer = ({
  collections,
  engine,
  frameAt = DEFAULT_FRAME_AT,
  width,
}: VideoTransformerArgs): UploadTransformer => {
  assertPosterOptions({ options: { frameAt, width }, path: '' })

  for (const [collectionSlug, collectionConfig] of Object.entries(collections)) {
    if (collectionConfig) {
      assertPosterOptions({ options: collectionConfig, path: `collections.${collectionSlug}.` })
    }
  }

  return {
    slug: videoTransformerSlug,
    canTransform: ({ collectionSlug }) => {
      const collectionConfig = collections[collectionSlug]

      if (!collectionConfig) {
        return false
      }

      const resolvedWidth = collectionConfig.width ?? width
      const options: VideoTransformOptions = {
        frameAt: collectionConfig.frameAt ?? frameAt,
        ...(resolvedWidth !== undefined && { width: resolvedWidth }),
      }

      return { canTransform: true, options }
    },
    init: (config) =>
      registerUploadVariants({
        collections: Object.fromEntries(
          Object.keys(collections).map((collectionSlug) => [
            collectionSlug,
            { variants: [{ name: posterVariantName }] },
          ]),
        ),
        config,
        transformerSlug: videoTransformerSlug,
      }),
    mimeTypes: ['video/*'],
    transformVariant: async ({ options, req, signal, source, variantName }) => {
      if (variantName !== posterVariantName) {
        return { status: 'skip' }
      }

      const { frameAt: resolvedFrameAt, width: resolvedWidth } = options as VideoTransformOptions

      try {
        const { durationInSeconds } = await engine.probe({ signal, source })
        const file = await engine.extractFrame({
          atSecond: resolveFrameSecond({ durationInSeconds, frameAt: resolvedFrameAt }),
          signal,
          source,
          width: resolvedWidth,
        })

        return { file, status: 'complete' }
      } catch (err) {
        if (err instanceof VideoFrameError) {
          req.payload.logger.warn({
            err,
            msg: `${videoTransformerSlug}: no poster for "${source.filename}"`,
          })

          return { status: 'skip' }
        }

        throw err
      }
    },
  }
}

function assertPosterOptions({ options, path }: { options: PosterOptions; path: string }): void {
  if (options.frameAt !== undefined && !isValidFrameAt(options.frameAt)) {
    throw new Error(
      `videoTransformer: ${path}frameAt must be seconds from 0 (for example 2.5) or a percentage from 0% to 100% (for example '50%'). Received ${JSON.stringify(options.frameAt)}.`,
    )
  }

  if (
    options.width !== undefined &&
    (!Number.isInteger(options.width) || (options.width as number) < 1)
  ) {
    throw new Error(
      `videoTransformer: ${path}width must be a whole number of pixels from 1. Received ${JSON.stringify(options.width)}.`,
    )
  }
}
