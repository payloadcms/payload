import type { ProbedImageSize } from 'payload'

import type { SharpDependency } from './types.js'

import { createSharpFromFile } from './createSharpFromFile.js'

/**
 * The image's size, or `undefined` when Sharp cannot read it. Sharp throws on truncated or
 * header-only files, and an unreadable size must not fail the upload.
 */
export async function probeImageFile({
  file,
  sharpDependency,
}: {
  file: File
  sharpDependency: SharpDependency
}): Promise<ProbedImageSize | undefined> {
  try {
    const { height, width } = await (
      await createSharpFromFile({ file, sharpDependency })
    ).metadata()

    return height && width ? { height, width } : undefined
  } catch {
    return undefined
  }
}
