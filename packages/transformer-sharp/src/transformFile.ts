import type { Crop, PayloadRequest, TransformFileArgs, TransformFileResult } from 'payload'
import type { ResizeOptions, SharpOptions } from 'sharp'

import { ValidationError } from 'payload'

import type { SharpCollectionConfig, SharpDependency } from './types.js'

import { ANIMATED_MIME_TYPES } from './animatedMimeTypes.js'
import { createSharpFromFile } from './createSharpFromFile.js'
import { getDecodedFrameCount } from './getDecodedFrameCount.js'
import { optionallyAppendMetadata } from './optionallyAppendMetadata.js'
import { probeImageFile, selectedPageOptions } from './probeImage.js'
import { getSavedCrop } from './readSavedTransforms.js'
import { DEFAULT_MAX_INPUT_PIXELS } from './types.js'

/**
 * Sharp's main-file stage: crops the file by the crop saved in `doc._transforms` (with
 * `resizeOptions` re-applied to the crop), or applies the collection's image adjustments. It runs
 * only on the main file, because `canTransform` declines variant runs. Sharp's sizes are made by
 * `transformVariant`. Never writes to storage.
 */
export function createTransformFile({
  collections,
  maxInputPixels: globalMaxInputPixels = DEFAULT_MAX_INPUT_PIXELS,
  sharpDependency,
}: {
  collections: Partial<Record<string, SharpCollectionConfig>>
  maxInputPixels?: number
  sharpDependency: SharpDependency
}): (args: TransformFileArgs) => Promise<TransformFileResult> {
  return async function transformFile({ collectionSlug, doc, file, req }) {
    const collectionUpload = collections[collectionSlug] ?? {}
    const crop = getSavedCrop({ doc })
    const {
      constructorOptions,
      formatOptions,
      maxInputPixels: collectionMaxInputPixels,
      resizeOptions,
      trimOptions,
      withMetadata,
    } = collectionUpload
    // The collection's own cap wins over the transformer's global one.
    const maxInputPixels = collectionMaxInputPixels ?? globalMaxInputPixels

    const fileIsAnimatedType = ANIMATED_MIME_TYPES.includes(file.type)
    const fileHasAdjustments = Boolean(
      resizeOptions || formatOptions || trimOptions || constructorOptions,
    )
    // The crop needs the file's size, and a file about to be decoded is refused from its
    // header-only probe before any pixel is decoded. A file that Sharp cannot read is not cropped.
    const willDecode = Boolean(crop || fileIsAnimatedType || fileHasAdjustments)
    const originalDimensions = willDecode
      ? await probeImageFile({ file, sharpDependency })
      : undefined

    if (originalDimensions) {
      // `metadata()` reads the header only, so the pixel count is known before any pixel is
      // decoded. The budget counts the frames Sharp decodes, not every page in the file:
      // a multi-page TIFF reads one page unless the decode options say otherwise. When the
      // decode selects a page, the count uses that page's size: the first page can be far
      // smaller than the page Sharp actually decodes. The crop below keeps the first
      // page's size, which is the size its saved coordinates are cut from.
      const selection = selectedPageOptions({ options: constructorOptions })
      const checkDimensions = selection
        ? ((await probeImageFile({ file, options: selection, sharpDependency })) ??
          originalDimensions)
        : originalDimensions
      const frameCount = getDecodedFrameCount({
        options: {
          ...constructorOptions,
          ...(fileIsAnimatedType ? { animated: true } : {}),
        },
        totalPages: originalDimensions.pages,
      })
      const sourcePixels = checkDimensions.width * checkDimensions.height * frameCount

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
                  height: checkDimensions.height,
                  maxInputPixels,
                  sourcePixels,
                  width: checkDimensions.width,
                },
              ),
              path: 'file',
            },
          ],
        })
      }
    }

    if (crop && originalDimensions) {
      return transformCrop({
        constructorOptions,
        crop,
        file,
        fileIsAnimatedType,
        maxInputPixels,
        originalDimensions,
        req,
        resizeOptions,
        sharpDependency,
        withMetadata,
      })
    }

    if (!fileIsAnimatedType && !fileHasAdjustments) {
      return { status: 'continue' }
    }

    const sharpOptions: SharpOptions = { ...constructorOptions }

    if (fileIsAnimatedType) {
      sharpOptions.animated = true
    }

    // pass rotate() to auto-rotate based on EXIF data. https://github.com/payloadcms/payload/pull/3081
    let sharpFile = (
      await createSharpFromFile({ file, maxInputPixels, options: sharpOptions, sharpDependency })
    ).rotate()

    if (resizeOptions) {
      sharpFile = sharpFile.resize(resizeOptions)
    }
    if (formatOptions) {
      sharpFile = sharpFile.toFormat(formatOptions.format, formatOptions.options)
    }
    if (trimOptions) {
      sharpFile = sharpFile.trim(trimOptions)
    }

    sharpFile = await optionallyAppendMetadata({ req, sharpFile, withMetadata })
    const { data: outputData } = await sharpFile.toBuffer({ resolveWithObject: true })

    return {
      file: new File([outputData], file.name, { type: file.type }),
      status: 'continue',
    }
  }
}

async function transformCrop({
  constructorOptions,
  crop,
  file,
  fileIsAnimatedType,
  maxInputPixels,
  originalDimensions,
  req,
  resizeOptions,
  sharpDependency,
  withMetadata,
}: {
  constructorOptions: SharpCollectionConfig['constructorOptions']
  crop: Omit<Crop, 'unit'>
  file: File
  fileIsAnimatedType: boolean
  maxInputPixels: number
  originalDimensions: { height: number; width: number }
  req: PayloadRequest
  resizeOptions: ResizeOptions | undefined
  sharpDependency: SharpDependency
  withMetadata: SharpCollectionConfig['withMetadata']
}): Promise<TransformFileResult> {
  // `constructorOptions` used to reach only the main file; a crop decodes the same
  // source, so it gets the same options (and the same input-pixel cap).
  const sharpOptions: SharpOptions = { ...constructorOptions }

  if (fileIsAnimatedType) {
    sharpOptions.animated = true
  }

  const newWidth = crop.width
  const newHeight = crop.height
  const dimensionsChanged =
    originalDimensions.width !== newWidth || originalDimensions.height !== newHeight

  let croppedFile = file

  if (dimensionsChanged) {
    const formattedCropData = {
      height: newHeight,
      // Core keeps a saved crop inside the original. This only guards a probe that differs.
      left: Math.min(crop.x, originalDimensions.width - newWidth),
      top: Math.min(crop.y, originalDimensions.height - newHeight),
      width: newWidth,
    }

    let cropped = (
      await createSharpFromFile({ file, maxInputPixels, options: sharpOptions, sharpDependency })
    ).extract(formattedCropData)
    cropped = await optionallyAppendMetadata({ req, sharpFile: cropped, withMetadata })
    const { data } = await cropped.toBuffer({ resolveWithObject: true })
    croppedFile = new File([data], file.name, { type: file.type })
  }

  if (resizeOptions && !resizeOptions.withoutEnlargement) {
    // When no extraction ran, `croppedFile` is the original source, so the
    // resize decodes it under the same constructor options (including a
    // stricter `limitInputPixels`) as the crop step. An encoded intermediate
    // is smaller than the source, so it keeps only the pixel limit — replaying
    // source options such as `page` onto it would be wrong. A `false` limit
    // must not override the cap, so only a numeric limit is carried over.
    const resizeSharpOptions: SharpOptions | undefined =
      croppedFile === file
        ? sharpOptions
        : typeof constructorOptions?.limitInputPixels === 'number'
          ? { limitInputPixels: constructorOptions.limitInputPixels }
          : undefined
    const sharpFile = await createSharpFromFile({
      file: croppedFile,
      maxInputPixels,
      options: resizeSharpOptions,
      sharpDependency,
    })
    const { data: resizedBuffer } = await sharpFile
      .resize({
        fit: resizeOptions.fit || 'cover',
        height: resizeOptions.height,
        position: resizeOptions.position || 'center',
        width: resizeOptions.width,
      })
      .toBuffer({ resolveWithObject: true })

    return {
      file: new File([resizedBuffer], file.name, { type: file.type }),
      status: 'continue',
    }
  }

  return {
    file: croppedFile,
    status: 'continue',
  }
}
