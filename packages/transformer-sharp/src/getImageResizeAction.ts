import type { ProbedImageSize } from 'payload'

import { isNumber } from 'payload/shared'

import type { SharpImageSize } from './types.js'

export type ImageResizeAction = 'omit' | 'resize' | 'resizeWithFocalPoint' | 'retain'

/**
 * Determine whether or not to resize the image.
 * - resize using image config
 * - resize using image config with focal adjustments
 * - keep the original dimensions or skip the variant
 *
 * `imageResizeConfig.withoutEnlargement`:
 * - undefined [default]: uploading images with smaller width AND height than the image size will return null
 * - false: always enlarge images to the image size
 * - true: if the image is smaller than the image size, return the original image
 *
 * `imageResizeConfig.withoutReduction`:
 * - false [default]: always enlarge images to the image size
 * - true: if the image is smaller than the image size, return the original image
 *
 * An explicit smaller-image policy takes precedence over the legacy default.
 */
export const getImageResizeAction = ({
  dimensions: originalImage,
  hasFocalPoint,
  imageResizeConfig,
}: {
  dimensions: ProbedImageSize
  hasFocalPoint?: boolean
  imageResizeConfig: SharpImageSize
}): ImageResizeAction => {
  const { fit, onSmallerImage, withoutEnlargement, withoutReduction } = imageResizeConfig
  const targetWidth = imageResizeConfig.width!
  const targetHeight = imageResizeConfig.height!

  const isSmaller =
    (targetWidth || targetHeight) &&
    (!targetWidth || originalImage.width < targetWidth) &&
    (!targetHeight || originalImage.height < targetHeight)

  if (isSmaller) {
    if (onSmallerImage === 'retain') {
      return 'retain'
    }

    if (
      onSmallerImage === 'skip' ||
      (onSmallerImage === undefined && withoutEnlargement === undefined)
    ) {
      return 'omit'
    }
  }

  const originalImageIsSmallerXOrY =
    originalImage.width < targetWidth || originalImage.height < targetHeight
  if (fit === 'contain' || fit === 'inside') {
    return 'resize'
  }
  if (!isNumber(targetHeight) && !isNumber(targetWidth)) {
    return 'resize'
  }

  const targetAspectRatio = targetWidth / targetHeight
  const originalAspectRatio = originalImage.width / originalImage.height
  if (originalAspectRatio === targetAspectRatio) {
    return 'resize'
  }

  if (withoutEnlargement && originalImageIsSmallerXOrY) {
    return 'resize'
  }
  if (withoutReduction && !originalImageIsSmallerXOrY) {
    return 'resize'
  }

  return hasFocalPoint ? 'resizeWithFocalPoint' : 'resize'
}
