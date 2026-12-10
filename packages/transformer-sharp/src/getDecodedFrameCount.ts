import type { SharpOptions } from 'sharp'

/**
 * How many frames Sharp decodes from a source with `totalPages` pages when
 * opened with `options`. Sharp reads one page unless told otherwise:
 * `animated` and `pages: -1` read them all, and an explicit `pages` reads
 * that slice, winning over `animated`, so an animated source with
 * `pages: 1` still decodes a single frame. An explicit `page` only sets
 * where decoding starts: with `animated` and no `pages`, Sharp decodes
 * every frame from `page` onward. `pages: 0` still decodes the page for a
 * source that ignores the option, so a non-empty range charges one frame.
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
    const remaining = totalPages - start

    if (remaining <= 0) {
      return 0
    }

    if (pages === -1) {
      return remaining
    }

    return Math.max(Math.min(pages, remaining), 1)
  }

  if (typeof options?.page === 'number') {
    return options?.animated ? Math.max(totalPages - options.page, 0) : 1
  }

  return options?.animated ? totalPages : 1
}
