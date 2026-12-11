import type { Metadata as SharpMetadata } from 'sharp'

import type { SharpDependency } from '../config/types.js'
import type { PayloadRequest } from '../types/index.js'
import type { ProbedImageSize } from './types.js'

import { probeImageSize, probeImageSizeFromPath } from './probeImageSize.js'

type Args = {
  file: PayloadRequest['file']
  /**
   * The configured `sharp` instance, when available. Preferred for reading
   * dimensions because it covers every format sharp can process. Falls back to
   * the dependency-free probe when sharp is not configured.
   */
  sharp?: SharpDependency
}

/**
 * The size and orientation fields of Sharp's metadata. `autoOrient` comes from Sharp 0.34 and
 * later, which is newer than the Sharp types this package is built with.
 */
type SharpSizeMetadata = {
  autoOrient?: { height: number; width: number }
} & Pick<SharpMetadata, 'height' | 'orientation' | 'width'>

/**
 * The image's size as it is shown, after its EXIF orientation, as browsers show it. `undefined`
 * when the metadata has no size.
 */
function getShownSize({
  autoOrient,
  height,
  orientation,
  width,
}: SharpSizeMetadata): ProbedImageSize | undefined {
  if (autoOrient) {
    return autoOrient.width && autoOrient.height
      ? { height: autoOrient.height, width: autoOrient.width }
      : undefined
  }

  // Sharp before 0.34 has no `autoOrient`. EXIF orientations 5–8 turn the image by 90° or 270°.
  if (!width || !height) {
    return undefined
  }

  return orientation && orientation >= 5 ? { height: width, width: height } : { height, width }
}

/**
 * The image's size as it is shown, after its orientation (EXIF, or `irot` in HEIF and AVIF).
 */
export async function getImageSize({ file, sharp }: Args): Promise<ProbedImageSize> {
  // `tempFilePath` may be an empty string when the file is held in memory
  const tempFilePath = file?.tempFilePath || undefined

  if (sharp) {
    try {
      const shownSize = getShownSize(await sharp(tempFilePath ?? file!.data).metadata())
      if (shownSize) {
        return shownSize
      }
    } catch {
      // sharp decodes the full image and rejects truncated/header-only files
      // that the byte-level probe can still measure, so fall through to it
    }
  }

  if (tempFilePath) {
    return probeImageSizeFromPath(tempFilePath)
  }

  return probeImageSize(file!.data)
}
