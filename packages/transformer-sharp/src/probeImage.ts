import type { ProbedSourceDimensions, SharpDependency } from './types.js'

import { createSharpFromFile } from './createSharpFromFile.js'

/**
 * The image's size, or `undefined` when Sharp cannot read it. Sharp throws on truncated or
 * header-only files, and an unreadable size must not fail the upload. The probe runs with
 * `limitInputPixels: false`: Sharp enforces that limit even on `metadata()`, so a capped
 * probe could not read the dimensions an over-cap source is refused for. `metadata()` only
 * reads the header, and every decode constructor still carries the cap.
 */
export async function probeImageFile({
  file,
  sharpDependency,
}: {
  file: File
  sharpDependency: SharpDependency
}): Promise<ProbedSourceDimensions | undefined> {
  try {
    const metadata = await (
      await createSharpFromFile({ file, options: { limitInputPixels: false }, sharpDependency })
    ).metadata()

    return metadata.height && metadata.width
      ? { height: metadata.height, pages: metadata.pages ?? 1, width: metadata.width }
      : undefined
  } catch {
    return undefined
  }
}
