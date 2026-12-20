import type { SharpOptions } from 'sharp'

import fs from 'fs/promises'

import type { SanitizedConfig } from '../config/types.js'
import type { PayloadRequest } from '../types/index.js'
import type { WithMetadata } from './optionallyAppendMetadata.js'
import type { UploadEdits } from './types.js'

import { isAnimatedImage } from './isAnimatedImage.js'
import { optionallyAppendMetadata } from './optionallyAppendMetadata.js'

const percentToPixel = (value: number, dimension: number) => {
  return Math.floor((value / 100) * dimension)
}

type CropImageArgs = {
  cropData: UploadEdits['crop']
  dimensions: { height: number; width: number }
  file: PayloadRequest['file']
  heightInPixels: number
  req?: PayloadRequest
  sharp: SanitizedConfig['sharp']
  widthInPixels: number
  withMetadata?: WithMetadata
}
export async function cropImage({
  cropData,
  dimensions,
  file: fileArg,
  heightInPixels,
  req,
  sharp,
  widthInPixels,
  withMetadata,
}: CropImageArgs) {
  try {
    const { x, y } = cropData!
    const file = fileArg!

    const fileIsAnimatedType = isAnimatedImage(file.mimetype)

    const sharpOptions: SharpOptions = {}

    if (fileIsAnimatedType) {
      sharpOptions.animated = true
    }

    const { height: originalHeight, width: originalWidth } = dimensions
    // Kept inside the original as it is shown
    const newWidth = Math.min(Number(widthInPixels), originalWidth)
    const newHeight = Math.min(Number(heightInPixels), originalHeight)

    const dimensionsChanged = originalWidth !== newWidth || originalHeight !== newHeight

    if (!dimensionsChanged) {
      let adjustedHeight = originalHeight

      if (fileIsAnimatedType) {
        const animatedMetadata = await sharp(
          file.tempFilePath || file.data,
          sharpOptions,
        ).metadata()
        adjustedHeight = animatedMetadata.pages ? animatedMetadata.height! : originalHeight
      }

      const data = file.tempFilePath ? await fs.readFile(file.tempFilePath) : file.data

      return {
        data,
        info: {
          height: adjustedHeight,
          size: data.length,
          width: originalWidth,
        },
      }
    }

    const formattedCropData = {
      height: newHeight,
      left: Math.max(0, Math.min(percentToPixel(x, originalWidth), originalWidth - newWidth)),
      top: Math.max(0, Math.min(percentToPixel(y, originalHeight), originalHeight - newHeight)),
      width: newWidth,
    }

    // The crop is in the pixels of the image as it is shown, so apply the EXIF orientation first
    let cropped = sharp(file.tempFilePath || file.data, sharpOptions)
      .rotate()
      .extract(formattedCropData)

    cropped = await optionallyAppendMetadata({
      req: req!,
      sharpFile: cropped,
      withMetadata: withMetadata!,
    })

    return await cropped.toBuffer({
      resolveWithObject: true,
    })
  } catch (error) {
    console.error(`Error cropping image:`, error)
    throw error
  }
}
