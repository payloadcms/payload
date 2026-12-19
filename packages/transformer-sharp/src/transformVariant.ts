import type {
  Document,
  FileSource,
  ImageSize,
  PayloadRequest,
  ProbedImageSize,
  TransformVariantArgs,
  TransformVariantResult,
} from 'payload'
import type { SharpOptions } from 'sharp'

import { ValidationError } from 'payload'

import type { SharpCollectionConfig, SharpDependency } from './types.js'

import { ANIMATED_MIME_TYPES } from './animatedMimeTypes.js'
import { createSharpFromSource, probeSource } from './createSharpFromSource.js'
import { getDecodedFrameCount } from './getDecodedFrameCount.js'
import { getImageResizeAction } from './getImageResizeAction.js'
import { optionallyAppendMetadata } from './optionallyAppendMetadata.js'
import { probeImageFile, selectedPageOptions } from './probeImage.js'
import { getSavedFocalPoint } from './readSavedTransforms.js'
import { sanitizeResizeConfig } from './sanitizeResizeConfig.js'
import { DEFAULT_MAX_INPUT_PIXELS } from './types.js'

/** The MIME type of each `formatOptions.format` that Sharp writes. */
const FORMAT_MIME_TYPES: Record<string, string> = {
  avif: 'image/avif',
  gif: 'image/gif',
  heif: 'image/heif',
  jp2: 'image/jp2',
  jpeg: 'image/jpeg',
  jpg: 'image/jpeg',
  jxl: 'image/jxl',
  png: 'image/png',
  tif: 'image/tiff',
  tiff: 'image/tiff',
  webp: 'image/webp',
}

/**
 * Creates Sharp's `transformVariant`. Each call makes one of the collection's `variants` from the
 * retained original, cut around the saved focal point when the size allows it. A size that is too
 * small to make, and an original that Sharp cannot read, are skipped and saved as null. When
 * `signal` aborts, the call throws before its next read or encode.
 */
export function createTransformVariant({
  collections,
  maxInputPixels: globalMaxInputPixels = DEFAULT_MAX_INPUT_PIXELS,
  sharpDependency,
}: {
  collections: Partial<Record<string, SharpCollectionConfig>>
  maxInputPixels?: number
  sharpDependency: SharpDependency
}): (args: TransformVariantArgs) => Promise<TransformVariantResult> {
  return async function transformVariant({
    collectionSlug,
    doc,
    originalSource,
    req,
    signal,
    variantName,
  }) {
    signal.throwIfAborted()

    const collectionUpload = collections[collectionSlug] ?? {}
    const sizeConfig = collectionUpload.variants?.find(({ name }) => name === variantName)
    const originalDimensions = sizeConfig
      ? await probeSource({ sharpDependency, source: originalSource })
      : undefined

    signal.throwIfAborted()

    if (!sizeConfig || !originalDimensions) {
      return { status: 'skip' }
    }

    // The collection's own cap wins over the transformer's global one. The probe reads the
    // header only, so the pixel count is known before any pixel is decoded. The budget
    // counts the frames Sharp decodes for the size, not every page in the file.
    // Throwing fails the upload; a skip would save the upload with the size as null.
    // When the decode selects a page, that page's size drives the count, the resize
    // admission, and the focal-point geometry: Sharp decodes the selected page, so
    // cutting from the first page's aspect ratio can extract outside the frame. The
    // file's total page count stays separate, for frame accounting only.
    const maxInputPixels = collectionUpload.maxInputPixels ?? globalMaxInputPixels
    const selection = selectedPageOptions({ options: collectionUpload.constructorOptions })
    const selectedDimensions = selection
      ? ((await probeSource({
          options: selection,
          sharpDependency,
          source: originalSource,
        })) ?? originalDimensions)
      : originalDimensions
    const frameCount = getDecodedFrameCount({
      options: {
        ...collectionUpload.constructorOptions,
        ...(ANIMATED_MIME_TYPES.includes(originalSource.mimeType) ? { animated: true } : {}),
      },
      totalPages: originalDimensions.pages,
    })
    const sourcePixels = selectedDimensions.width * selectedDimensions.height * frameCount

    if (sourcePixels > maxInputPixels) {
      throw new ValidationError({
        errors: [
          {
            message: req.t(
              frameCount > 1
              ? 'upload:imageExceedsMaxInputPixelsFrames'
              : 'upload:imageExceedsMaxInputPixels',
              {
                frameCount,
                height: selectedDimensions.height,
                maxInputPixels,
                sourcePixels,
                width: selectedDimensions.width,
              },
            ),
            path: 'file',
          },
        ],
      })
    }

    const imageResizeConfig = sanitizeResizeConfig(sizeConfig)
    // Same precedence `init()` applies: Sharp's setting, else the collection's own `focalPoint`.
    const isFocalPointEnabled =
      (collectionUpload.focalPoint ??
        req.payload.collections[collectionSlug]?.config.upload?.focalPoint) !== false
    const resizeAction = getImageResizeAction({
      dimensions: selectedDimensions,
      // Whether a size may use a focal point. It is used only when one is saved.
      hasFocalPoint: isFocalPointEnabled,
      imageResizeConfig,
    })

    if (resizeAction === 'omit') {
      return { status: 'skip' }
    }

    const file = await resizeFromSource({
      canUseFocalPoint: resizeAction === 'resizeWithFocalPoint',
      constructorOptions: collectionUpload.constructorOptions,
      doc,
      imageResizeConfig,
      maxInputPixels,
      originalDimensions: selectedDimensions,
      req,
      sharpDependency,
      signal,
      source: originalSource,
      withMetadata: collectionUpload.withMetadata,
    })
    const size = await probeImageFile({ file, sharpDependency })

    return { file, height: size?.height, status: 'complete', width: size?.width }
  }
}

/** One size from the source: a cut around the saved focal point, or a resize with its config. */
async function resizeFromSource({
  canUseFocalPoint,
  constructorOptions,
  doc,
  imageResizeConfig,
  maxInputPixels,
  originalDimensions,
  req,
  sharpDependency,
  signal,
  source,
  withMetadata,
}: {
  canUseFocalPoint: boolean
  constructorOptions: SharpCollectionConfig['constructorOptions']
  doc: Readonly<Document>
  imageResizeConfig: ImageSize
  maxInputPixels: number
  originalDimensions: ProbedImageSize
  req: PayloadRequest
  sharpDependency: SharpDependency
  /** Checked before each encode, so an aborted upload stops before the expensive work. */
  signal: AbortSignal
  source: FileSource
  withMetadata: SharpCollectionConfig['withMetadata']
}): Promise<File> {
  const focalPoint = canUseFocalPoint ? getSavedFocalPoint({ doc }) : undefined
  // `constructorOptions` used to reach only the main file; a size decodes the same
  // source, so it gets the same options (and the same input-pixel cap).
  const sharpOptions: SharpOptions = { ...constructorOptions }

  if (ANIMATED_MIME_TYPES.includes(source.mimeType)) {
    sharpOptions.animated = true
  }

  const sharpBase = (
    await createSharpFromSource({ maxInputPixels, options: sharpOptions, sharpDependency, source })
  ).rotate()
  const originalImageMeta = await sharpBase.metadata()

  let adjustedDimensions = { ...originalDimensions }

  if ([5, 6, 7, 8].includes(originalImageMeta.orientation!)) {
    adjustedDimensions = {
      height: originalDimensions.width,
      width: originalDimensions.height,
    }
  }

  let resized = sharpBase.clone()

  if (focalPoint) {
    let { height: resizeHeight, width: resizeWidth } = imageResizeConfig

    const originalAspectRatio = adjustedDimensions.width / adjustedDimensions.height

    if (resizeHeight && !resizeWidth) {
      resizeWidth = Math.round(resizeHeight * originalAspectRatio)
    }
    if (resizeWidth && !resizeHeight) {
      resizeHeight = Math.round(resizeWidth / originalAspectRatio)
    }
    if (!resizeHeight) {
      resizeHeight = originalImageMeta.height
    }
    if (!resizeWidth) {
      resizeWidth = originalImageMeta.width
    }

    const resizeAspectRatio = resizeWidth / resizeHeight
    const prioritizeHeight = resizeAspectRatio < originalAspectRatio

    resized = resized.resize({
      fastShrinkOnLoad: false,
      height: prioritizeHeight ? resizeHeight : undefined,
      width: prioritizeHeight ? undefined : resizeWidth,
    })

    const metadataAppended = await optionallyAppendMetadata({
      req,
      sharpFile: resized,
      withMetadata,
    })
    signal.throwIfAborted()
    const { info } = await metadataAppended.toBuffer({ resolveWithObject: true })

    // `info.height` spans every decoded frame for an animated source, while the
    // resize that ran before this call already cut each frame to `pageHeight`.
    // Dividing by the source's page count instead would use a fraction of one
    // frame whenever the decode selected fewer pages than the source has.
    const resizedHeight = info.pageHeight ?? info.height
    const resizedWidth = info.width

    const halfResizeX = resizeWidth / 2
    const xFocalCenter = resizedWidth * (focalPoint.x / 100)
    let leftBound = xFocalCenter - halfResizeX
    if (xFocalCenter + halfResizeX > resizedWidth) {
      leftBound = resizedWidth - resizeWidth
    }
    if (leftBound < 0) {
      leftBound = 0
    }

    const halfResizeY = resizeHeight / 2
    const yFocalCenter = resizedHeight * (focalPoint.y / 100)
    let topBound = yFocalCenter - halfResizeY
    if (yFocalCenter + halfResizeY > resizedHeight) {
      topBound = resizedHeight - resizeHeight
    }
    if (topBound < 0) {
      topBound = 0
    }

    resized = resized.extract({
      height: resizeHeight,
      left: Math.floor(leftBound),
      top: Math.floor(topBound),
      width: resizeWidth,
    })
  } else {
    resized = resized.resize(imageResizeConfig)
  }

  if (imageResizeConfig.formatOptions) {
    resized = resized.toFormat(
      imageResizeConfig.formatOptions.format,
      imageResizeConfig.formatOptions.options,
    )
  }
  if (imageResizeConfig.trimOptions) {
    resized = resized.trim(imageResizeConfig.trimOptions)
  }

  resized = await optionallyAppendMetadata({ req, sharpFile: resized, withMetadata })
  signal.throwIfAborted()
  const { data: outputData, info } = await resized.toBuffer({ resolveWithObject: true })

  return new File([outputData], source.filename, {
    type: getVariantMimeType({
      imageResizeConfig,
      mimeType: source.mimeType,
      writtenFormat: info.format,
    }),
  })
}

/**
 * The variant's type, from the format that Sharp wrote. It can differ from `formatOptions`: with
 * `force: false`, Sharp keeps the input format. Sharp writes AVIF with its HEIF encoder and reports
 * it as `heif`, so `heif` is AVIF when the size asked for AVIF. When Sharp reports no format, the
 * type comes from `formatOptions`, else from the original. The requested format is a name, such as
 * `'webp'`, or one of Sharp's format objects, such as `sharp.format.webp`, named by its `id`. Later
 * stages are chosen by this type, so a WebP size reaches the stages that accept WebP.
 */
function getVariantMimeType({
  imageResizeConfig,
  mimeType,
  writtenFormat,
}: {
  imageResizeConfig: ImageSize
  mimeType: string
  /** The `format` from Sharp's output info. */
  writtenFormat: string | undefined
}): string {
  const format = imageResizeConfig.formatOptions?.format
  const formatName = typeof format === 'string' ? format : format?.id

  if (writtenFormat === 'heif') {
    return formatName === 'avif' ? 'image/avif' : 'image/heif'
  }

  return (
    (writtenFormat && FORMAT_MIME_TYPES[writtenFormat]) ||
    (formatName && FORMAT_MIME_TYPES[formatName]) ||
    mimeType
  )
}
