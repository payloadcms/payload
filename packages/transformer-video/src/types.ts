import type { FileSource } from 'payload'

/**
 * Where to take the poster frame: seconds from the start (`2.5`), or a percentage of the
 * duration (`'50%'`).
 */
export type FrameAt = `${number}%` | number

export type ProbeArgs = {
  /** Stop the work when this is aborted. */
  signal: AbortSignal
  /** The video. Read it through `streamFile` or `readFileBytes`; never write to storage. */
  source: FileSource
}

export type VideoProbe = {
  /** The video's duration, when the engine can find it. */
  durationInSeconds?: number
}

export type ExtractFrameArgs = {
  /** The time of the frame, in seconds from the start. The transformer already resolved `frameAt`. */
  atSecond: number
  /** Stop the work when this is aborted. */
  signal: AbortSignal
  /** The video. Read it through `streamFile` or `readFileBytes`; never write to storage. */
  source: FileSource
  /** Scale the frame down to this width. Never scale up. Not set: the video's own width. */
  width?: number
}

/**
 * Reads a video for one host. The transformer resolves the options and the frame time, so the
 * engine only reads the video. An engine never writes to storage.
 *
 * An engine throws a `VideoFrameError` when it cannot read the video: the poster is then `null`
 * and the upload still succeeds. Any other error fails the upload.
 */
export type VideoEngine = {
  /** Takes one frame and returns it as an image file. */
  extractFrame: (args: ExtractFrameArgs) => Promise<File>
  /**
   * Finds the duration. Return no duration when it is not known: a percentage `frameAt` then gives
   * the first frame.
   */
  probe: (args: ProbeArgs) => Promise<VideoProbe>
}

export type PosterOptions = {
  /**
   * Where to take the poster frame.
   * @default '50%'
   */
  frameAt?: FrameAt
  /** Scale the poster down to this width in pixels. Never scale up. Not set: the video's own width. */
  width?: number
}

/** Overrides the transformer's options for one collection. */
export type VideoCollectionConfig = PosterOptions

export type VideoTransformerArgs = {
  /** The upload collections that get a `poster` variant for videos. */
  collections: Partial<Record<string, VideoCollectionConfig>>
  /**
   * Reads the video, for example `ffmpegEngine()` from `@payloadcms/transformer-video/ffmpeg`, or
   * `cloudflareMediaEngine()` from `@payloadcms/transformer-video/cloudflare`.
   */
  engine: VideoEngine
} & PosterOptions

/** The options that `canTransform` gives `transformVariant`. */
export type VideoTransformOptions = {
  frameAt: FrameAt
  width?: number
}
