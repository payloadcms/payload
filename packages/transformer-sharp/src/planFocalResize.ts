import type { FocalPoint, ProbedImageSize } from 'payload'

export type FocalResizePlan = {
  extract: {
    height: number
    left: number
    top: number
    width: number
  }
  resize: {
    height: number
    width: number
  }
}

/**
 * Computes the intermediate resize dimensions and post-resize extract region for a focal-point
 * variant from the source's oriented (post-EXIF-rotation) per-frame dimensions.
 *
 * Passing both `resize.width` and `resize.height` explicitly to Sharp with `fit: 'fill'` ensures
 * Sharp produces those exact intermediate dimensions in a single streaming pipeline without an
 * uncropped `toBuffer()` encode, while guaranteeing the clamped extract box stays within bounds
 * even when implicit aspect-ratio rounding would differ by 1px.
 */
export function planFocalResize({
  focalPoint,
  sourceDimensions,
  targetHeight,
  targetWidth,
}: {
  focalPoint: FocalPoint
  sourceDimensions: ProbedImageSize
  targetHeight?: null | number
  targetWidth?: null | number
}): FocalResizePlan {
  const originalAspectRatio = sourceDimensions.width / sourceDimensions.height

  let extractWidth = targetWidth ?? undefined
  let extractHeight = targetHeight ?? undefined

  if (extractHeight && !extractWidth) {
    extractWidth = Math.max(1, Math.round(extractHeight * originalAspectRatio))
  }
  if (extractWidth && !extractHeight) {
    extractHeight = Math.max(1, Math.round(extractWidth / originalAspectRatio))
  }
  if (!extractHeight) {
    extractHeight = sourceDimensions.height
  }
  if (!extractWidth) {
    extractWidth = sourceDimensions.width
  }

  const resizeAspectRatio = extractWidth / extractHeight
  const prioritizeHeight = resizeAspectRatio < originalAspectRatio

  const scaledWidth = prioritizeHeight
    ? Math.max(
        extractWidth,
        Math.round(sourceDimensions.width * (extractHeight / sourceDimensions.height)),
      )
    : extractWidth
  const scaledHeight = prioritizeHeight
    ? extractHeight
    : Math.max(
        extractHeight,
        Math.round(sourceDimensions.height * (extractWidth / sourceDimensions.width)),
      )

  return {
    extract: {
      height: extractHeight,
      left: clampExtractOffset({
        extractLength: extractWidth,
        focalPercent: focalPoint.x,
        scaledLength: scaledWidth,
      }),
      top: clampExtractOffset({
        extractLength: extractHeight,
        focalPercent: focalPoint.y,
        scaledLength: scaledHeight,
      }),
      width: extractWidth,
    },
    resize: {
      height: scaledHeight,
      width: scaledWidth,
    },
  }
}

function clampExtractOffset({
  extractLength,
  focalPercent,
  scaledLength,
}: {
  extractLength: number
  focalPercent: number
  scaledLength: number
}): number {
  const focalCenter = scaledLength * (focalPercent / 100)
  const maxOffset = scaledLength - extractLength
  const rawOffset = Math.floor(focalCenter - extractLength / 2)

  return Math.min(Math.max(0, rawOffset), maxOffset)
}
