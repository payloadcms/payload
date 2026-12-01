import type { FrameAt } from './types.js'

/** A seek to the exact end of a video gives no frame, so the time stays this far before it. */
const SECONDS_BEFORE_END = 0.1

/**
 * Turns `frameAt` into seconds from the start. A percentage needs the duration; when the duration
 * is not known, a percentage gives the first frame.
 */
export function resolveFrameSecond({
  durationInSeconds,
  frameAt,
}: {
  durationInSeconds: number | undefined
  frameAt: FrameAt
}): number {
  const hasDuration = typeof durationInSeconds === 'number' && durationInSeconds > 0

  const requestedSecond =
    typeof frameAt === 'number'
      ? frameAt
      : hasDuration
        ? (durationInSeconds * parseFloat(frameAt)) / 100
        : 0

  if (!hasDuration) {
    return Math.max(0, requestedSecond)
  }

  const lastSecond = Math.max(0, durationInSeconds - SECONDS_BEFORE_END)

  return Math.round(Math.min(Math.max(0, requestedSecond), lastSecond) * 1000) / 1000
}

/** Returns true when `frameAt` is a finite number of seconds from 0, or a percentage from 0 to 100. */
export function isValidFrameAt(frameAt: unknown): frameAt is FrameAt {
  if (typeof frameAt === 'number') {
    return Number.isFinite(frameAt) && frameAt >= 0
  }

  if (typeof frameAt !== 'string' || !/^\d+(?:\.\d+)?%$/.test(frameAt)) {
    return false
  }

  return parseFloat(frameAt) <= 100
}
