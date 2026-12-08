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

  return orientation && orientation >= 5 ? { height: width, width: height } : { height, width }
}

/**
 * The image's size as it is shown (see `getShownSize`), or `undefined` when Sharp cannot read it.
 * Sharp throws on truncated or header-only files, and an unreadable size must not fail the upload.
 */
export async function probeImageFile({
  file,
  sharpDependency,
}: {
  file: File
  sharpDependency: SharpDependency
}): Promise<ProbedImageSize | undefined> {
  try {
    return getShownSize(await (await createSharpFromFile({ file, sharpDependency })).metadata())
  } catch {
    return undefined
  }
}
