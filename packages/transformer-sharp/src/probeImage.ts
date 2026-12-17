import type { ProbedImageSize } from 'payload'
import type { Metadata as SharpMetadata } from 'sharp'

import type { SharpDependency } from './types.js'

import { createSharpFromFile } from './createSharpFromFile.js'

/**
 * The image's size as it is shown, after its EXIF orientation, as browsers show it. `undefined`
 * when the metadata has no size.
 */
export function getShownSize({
  autoOrient,
  height,
  orientation,
  width,
}: Pick<SharpMetadata, 'autoOrient' | 'height' | 'orientation' | 'width'>):
  | ProbedImageSize
  | undefined {
  if (autoOrient) {
    return autoOrient.width && autoOrient.height
      ? { height: autoOrient.height, width: autoOrient.width }
      : undefined
  }

  // Sharp before 0.34, which the `sharp` option can supply, has no `autoOrient`. EXIF
  // orientations 5–8 turn the image by 90° or 270°.
  if (!width || !height) {
    return undefined
  }

  return orientation && orientation >= 5 && orientation <= 8
    ? { height: width, width: height }
    : { height, width }
}

/**
 * Whether a file's EXIF orientation is applied when it is measured and cropped. Browsers show a
 * WebP unturned, so the crop editor and core's probe use its stored pixels, and so does Sharp.
 */
export const usesOrientation = ({ mimeType }: { mimeType: string }): boolean =>
  mimeType !== 'image/webp'

/**
 * The image's size as it is shown (see `getShownSize` and `usesOrientation`), or `undefined` when
 * Sharp cannot read it. Sharp throws on truncated or header-only files, and an unreadable size must
 * not fail the upload.
 */
export async function probeImageFile({
  file,
  sharpDependency,
}: {
  file: File
  sharpDependency: SharpDependency
}): Promise<ProbedImageSize | undefined> {
  try {
    const metadata = await (await createSharpFromFile({ file, sharpDependency })).metadata()

    if (!usesOrientation({ mimeType: file.type })) {
      return metadata.width && metadata.height
        ? { height: metadata.height, width: metadata.width }
        : undefined
    }

    return getShownSize(metadata)
  } catch {
    return undefined
  }
}
