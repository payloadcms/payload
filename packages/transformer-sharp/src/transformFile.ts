import type { Crop, PayloadRequest, TransformFileArgs, TransformFileResult } from 'payload'
import type { ResizeOptions, SharpOptions } from 'sharp'

import type { SharpCollectionConfig, SharpDependency } from './types.js'

import { ANIMATED_MIME_TYPES } from './animatedMimeTypes.js'
import { createSharpFromFile } from './createSharpFromFile.js'
import { optionallyAppendMetadata } from './optionallyAppendMetadata.js'
import { probeImageFile } from './probeImage.js'
import { getSavedCrop } from './readSavedTransforms.js'

/**
 * Sharp's main-file stage: crops the file by the crop saved in `doc._transforms` (with
 * `resizeOptions` re-applied to the crop), or applies the collection's image adjustments. Sharp's
 * sizes are made by `transformVariant`. Never writes to storage.
 */
export function createTransformFile({
  collections,
  sharpDependency,
}: {
  collections: Partial<Record<string, SharpCollectionConfig>>
  sharpDependency: SharpDependency
}): (args: TransformFileArgs) => Promise<TransformFileResult> {
  return async function transformFile({ collectionSlug, doc, file, req, variantName }) {
    // `crop` belongs to the main file. Each variant's owner decides whether its variants get it.
    // Sharp makes its own sizes from the uncropped original.
    if (variantName) {
      return { status: 'continue' }
    }

    const collectionUpload = collections[collectionSlug] ?? {}
    const crop = getSavedCrop({ doc })
    const { constructorOptions, formatOptions, resizeOptions, trimOptions, withMetadata } =
      collectionUpload

    const fileIsAnimatedType = ANIMATED_MIME_TYPES.includes(file.type)
    const fileHasAdjustments = Boolean(
      resizeOptions || formatOptions || trimOptions || constructorOptions,
    )
    // The crop needs the file's size. A file that Sharp cannot read is not cropped.
    const originalDimensions = crop ? await probeImageFile({ file, sharpDependency }) : undefined

    if (crop && originalDimensions) {
      return transformCrop({
        crop,
        file,
        fileIsAnimatedType,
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
      await createSharpFromFile({ file, options: sharpOptions, sharpDependency })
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
  crop,
  file,
  fileIsAnimatedType,
  originalDimensions,
  req,
  resizeOptions,
  sharpDependency,
  withMetadata,
}: {
  crop: Omit<Crop, 'unit'>
  file: File
  fileIsAnimatedType: boolean
  originalDimensions: { height: number; width: number }
  req: PayloadRequest
  resizeOptions: ResizeOptions | undefined
  sharpDependency: SharpDependency
  withMetadata: SharpCollectionConfig['withMetadata']
}): Promise<TransformFileResult> {
  const sharpOptions: SharpOptions = fileIsAnimatedType ? { animated: true } : {}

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
      await createSharpFromFile({ file, options: sharpOptions, sharpDependency })
    ).extract(formattedCropData)
    cropped = await optionallyAppendMetadata({ req, sharpFile: cropped, withMetadata })
    const { data } = await cropped.toBuffer({ resolveWithObject: true })
    croppedFile = new File([data], file.name, { type: file.type })
  }

  if (resizeOptions && !resizeOptions.withoutEnlargement) {
    const sharpFile = await createSharpFromFile({ file: croppedFile, sharpDependency })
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
