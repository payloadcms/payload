import type {
  Crop,
  Document,
  PayloadRequest,
  TransformFileArgs,
  TransformFileResult,
} from 'payload'
import type { ResizeOptions, SharpOptions } from 'sharp'

import type { SharpDependency, SharpUploadTaskOptions } from './types.js'

import { createSharpFromFile } from './createSharpFromFile.js'
import { optionallyAppendMetadata } from './optionallyAppendMetadata.js'
import { getSavedCrop, getSavedFocalPoint } from './readSavedTransforms.js'

const ANIMATED_MIME_TYPES = ['image/avif', 'image/gif', 'image/webp']

/**
 * The Sharp package's public one-file-in/one-file-out upload primitive.
 * `options.kind` selects which legacy task to run: the main file (cropped by the
 * crop saved in `doc._transforms`, with `resizeOptions` re-applied to the crop
 * output), or one named legacy image size. Never writes to storage.
 */
export function createTransformFile({ sharpDependency }: { sharpDependency: SharpDependency }) {
  return async function transformFile({
    doc,
    file,
    options,
    req,
  }: TransformFileArgs<SharpUploadTaskOptions>): Promise<TransformFileResult> {
    if (options.kind === 'main') {
      return transformMain({ doc, file, options, req, sharpDependency })
    }

    return transformSize({ doc, file, options, req, sharpDependency })
  }
}

async function transformMain({
  doc,
  file,
  options,
  req,
  sharpDependency,
}: {
  doc: Document
  file: File
  options: Extract<SharpUploadTaskOptions, { kind: 'main' }>
  req: PayloadRequest
  sharpDependency: SharpDependency
}): Promise<TransformFileResult> {
  const { collectionUpload, cropSize, originalDimensions } = options
  // A full-image selection saves no crop, but a request crop size still extracts from the corner.
  const crop = getSavedCrop({ doc }) ?? (cropSize ? { ...cropSize, x: 0, y: 0 } : undefined)
  const { constructorOptions, formatOptions, resizeOptions, trimOptions, withMetadata } =
    collectionUpload

  const fileIsAnimatedType = ANIMATED_MIME_TYPES.includes(file.type)
  const fileHasAdjustments = Boolean(
    resizeOptions || formatOptions || trimOptions || constructorOptions,
  )

  if (crop && originalDimensions) {
    return transformCrop({
      crop,
      cropSize,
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

async function transformCrop({
  crop,
  cropSize,
  file,
  fileIsAnimatedType,
  originalDimensions,
  req,
  resizeOptions,
  sharpDependency,
  withMetadata,
}: {
  crop: Omit<Crop, 'unit'>
  cropSize: Extract<SharpUploadTaskOptions, { kind: 'main' }>['cropSize']
  file: File
  fileIsAnimatedType: boolean
  originalDimensions: { height: number; width: number }
  req: PayloadRequest
  resizeOptions: ResizeOptions | undefined
  sharpDependency: SharpDependency
  withMetadata: SharpUploadTaskOptions['collectionUpload']['withMetadata']
}): Promise<TransformFileResult> {
  const sharpOptions: SharpOptions = fileIsAnimatedType ? { animated: true } : {}

  // Kept inside the original. A request crop size larger than the saved crop could pass the far
  // edge, and a document saved before sizes followed the EXIF orientation has its crop in the
  // unturned pixels.
  const newWidth = Math.min(Number(cropSize?.width ?? crop.width), originalDimensions.width)
  const newHeight = Math.min(Number(cropSize?.height ?? crop.height), originalDimensions.height)
  const dimensionsChanged =
    originalDimensions.width !== newWidth || originalDimensions.height !== newHeight

  let croppedFile = file

  if (dimensionsChanged) {
    const formattedCropData = {
      height: newHeight,
      left: Math.max(0, Math.min(crop.x, originalDimensions.width - newWidth)),
      top: Math.max(0, Math.min(crop.y, originalDimensions.height - newHeight)),
      width: newWidth,
    }

    // The crop is in the pixels of the image as it is shown, so apply the EXIF orientation first
    let cropped = (await createSharpFromFile({ file, options: sharpOptions, sharpDependency }))
      .rotate()
      .extract(formattedCropData)
    cropped = await optionallyAppendMetadata({ req, sharpFile: cropped, withMetadata })
    const { data } = await cropped.toBuffer({ resolveWithObject: true })
    croppedFile = new File([data], file.name, { type: file.type })
  }

  if (resizeOptions && !resizeOptions.withoutEnlargement) {
    // Without an extract above, the file still has its EXIF orientation. On a turned file this
    // does nothing.
    const sharpFile = await createSharpFromFile({ file: croppedFile, sharpDependency })
    const { data: resizedBuffer } = await sharpFile
      .rotate()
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

async function transformSize({
  doc,
  file,
  options,
  req,
  sharpDependency,
}: {
  doc: Document
  file: File
  options: Extract<SharpUploadTaskOptions, { kind: 'size' }>
  req: PayloadRequest
  sharpDependency: SharpDependency
}): Promise<TransformFileResult> {
  const { canUseFocalPoint, collectionUpload, imageResizeConfig, originalDimensions } = options
  const focalPoint = canUseFocalPoint ? getSavedFocalPoint({ doc }) : undefined
  const { withMetadata } = collectionUpload

  const fileIsAnimatedType = ANIMATED_MIME_TYPES.includes(file.type)
  const sharpOptions: SharpOptions = fileIsAnimatedType ? { animated: true } : {}

  const sharpBase = (
    await createSharpFromFile({ file, options: sharpOptions, sharpDependency })
  ).rotate()
  const originalImageMeta = await sharpBase.metadata()

  let resized = sharpBase.clone()

  if (focalPoint) {
    let { height: resizeHeight, width: resizeWidth } = imageResizeConfig

    // `originalDimensions` is the size after the EXIF orientation, like the `rotate()` above
    const originalAspectRatio = originalDimensions.width / originalDimensions.height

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
    const { info } = await metadataAppended.toBuffer({ resolveWithObject: true })

    const resizedHeight = originalImageMeta.pages
      ? info.height / originalImageMeta.pages
      : info.height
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
  const { data: outputData } = await resized.toBuffer({ resolveWithObject: true })

  return {
    file: new File([outputData], file.name, { type: file.type }),
    status: 'continue',
  }
}
