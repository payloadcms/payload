import type { SharpOptions } from 'sharp'

import type { ProbedSourceDimensions, SharpDependency } from './types.js'

import { createSharpFromFile } from './createSharpFromFile.js'

/**
 * The page slice a decode selects, for probing the dimensions of the page
 * Sharp actually decodes instead of the first page's. Only `page` and
 * `pages` are carried: `animated` would make `metadata()` return the
 * stacked height of an animated source, and a heterogeneous multi-page
 * TIFF throws when read as animated, so the probe stays un-animated and
 * its height is already one frame's height. A multi-frame selection is
 * probed as one frame at its start: `metadata()` on the whole selection
 * returns the stacked height of the selected frames, which the frame
 * count would then count again. The count stays separate.
 */
export function selectedPageOptions({
  options,
}: {
  options: SharpOptions | undefined
}): Pick<SharpOptions, 'page' | 'pages'> | undefined {
  const page = options?.page
  const pages = options?.pages

  if (typeof page !== 'number' && typeof pages !== 'number') {
    return undefined
  }

  if (typeof pages === 'number' && pages !== 0 && pages !== 1) {
    return {
      ...(typeof page === 'number' ? { page } : {}),
      pages: 1,
    }
  }

  return {
    ...(typeof page === 'number' ? { page } : {}),
    ...(typeof pages === 'number' ? { pages } : {}),
  }
}

/**
 * The image's size, or `undefined` when Sharp cannot read it. Sharp throws on truncated or
 * header-only files, and an unreadable size must not fail the upload. The probe runs with
 * `limitInputPixels: false`: Sharp enforces that limit even on `metadata()`, so a capped
 * probe could not read the dimensions an over-cap source is refused for. `metadata()` only
 * reads the header, and every decode constructor still carries the cap. When `options`
 * selects a page, the returned size is that page's, not the first page's.
 */
export async function probeImageFile({
  file,
  options,
  sharpDependency,
}: {
  file: File
  options?: Pick<SharpOptions, 'page' | 'pages'>
  sharpDependency: SharpDependency
}): Promise<ProbedSourceDimensions | undefined> {
  try {
    const metadata = await (
      await createSharpFromFile({
        file,
        options: { ...options, limitInputPixels: false },
        sharpDependency,
      })
    ).metadata()

    return metadata.height && metadata.width
      ? { height: metadata.height, pages: metadata.pages ?? 1, width: metadata.width }
      : undefined
  } catch {
    return undefined
  }
}
