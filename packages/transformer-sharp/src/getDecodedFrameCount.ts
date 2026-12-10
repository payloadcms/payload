import type { SharpOptions } from 'sharp'

/**
 * How many frames Sharp decodes from a source with `totalPages` pages when
 * opened with `options`. Sharp reads one page unless told otherwise:
 * `animated` and `pages: -1` read them all, and an explicit `page` or
 * `pages` reads that slice. `page` and `pages` win over `animated`, so an
 * animated source with `pages: 1` still decodes a single frame.
 */
export function getDecodedFrameCount({
  options,
  totalPages,
}: {
  options: SharpOptions | undefined
  totalPages: number
}): number {
  const pages = options?.pages

  if (typeof pages === 'number') {
    const start = options?.page ?? 0

    if (pages === -1) {
      return Math.max(totalPages - start, 0)
    }

    return Math.max(Math.min(pages, totalPages - start), 0)
  }

  if (typeof options?.page === 'number') {
    return 1
  }

  return options?.animated ? totalPages : 1
}
