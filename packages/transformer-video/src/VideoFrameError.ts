/**
 * An engine throws this when it cannot read the video, for example an unknown codec or a broken
 * file. The transformer then skips the poster, and the upload still succeeds.
 */
export class VideoFrameError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options)
    this.name = 'VideoFrameError'
  }
}
