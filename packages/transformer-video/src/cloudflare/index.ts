import type { VideoEngine } from '../types.js'

import { getPosterFilename } from '../getPosterFilename.js'
import { readMp4Duration } from '../mp4/readMp4Duration.js'
import { VideoFrameError } from '../VideoFrameError.js'

/** The binding accepts videos up to 100 MB. */
const MAX_INPUT_BYTES = 100 * 1024 * 1024

/** The binding accepts widths from 10 to 2000 pixels. */
const MIN_WIDTH = 10
const MAX_WIDTH = 2000

/** The part of Cloudflare's `MediaTransformationOutputOptions` this engine uses. */
export type CloudflareMediaOutputOptions = {
  format: 'jpg' | 'png'
  mode: 'frame'
  /** Whole seconds, for example `'2s'`. */
  time: string
}

type CloudflareMediaResult = {
  response: () => Promise<Response>
}

/**
 * The part of Cloudflare's Media Transformations binding (`MediaBinding` in
 * `@cloudflare/workers-types`) this engine uses. Plain types, so the package has no dependency on
 * Cloudflare's types.
 */
export type CloudflareMediaBinding = {
  input: (media: ReadableStream<Uint8Array>) => {
    output: (options: CloudflareMediaOutputOptions) => CloudflareMediaResult
    transform: (options: { fit: 'scale-down'; width: number }) => {
      output: (options: CloudflareMediaOutputOptions) => CloudflareMediaResult
    }
  }
}

export type CloudflareMediaEngineArgs = {
  /**
   * The Media Transformations binding (`"media": { "binding": "MEDIA" }` in the Wrangler config), or
   * a function that returns it, for example `() => getCloudflareContext().env.MEDIA`.
   */
  binding: (() => CloudflareMediaBinding | Promise<CloudflareMediaBinding>) | CloudflareMediaBinding
}

/**
 * Takes the frame with Cloudflare Media Transformations, for Cloudflare Workers. It starts no
 * process and uses no Node module.
 *
 * - `probe` reads the duration from the MP4 header with a few small byte-range reads.
 * - `extractFrame` sends the whole video to the binding. The binding accepts MP4 files with H.264
 *   video, up to 100 MB and 10 minutes. Other videos get no poster.
 */
export const cloudflareMediaEngine = ({ binding }: CloudflareMediaEngineArgs): VideoEngine => ({
  extractFrame: async ({ atSecond, signal, source, width }) => {
    signal.throwIfAborted()

    if (width !== undefined && (width < MIN_WIDTH || width > MAX_WIDTH)) {
      throw new Error(
        `cloudflareMediaEngine: the width must be from ${MIN_WIDTH} to ${MAX_WIDTH} pixels. Received ${width}.`,
      )
    }

    if (source.sizeInBytes > MAX_INPUT_BYTES) {
      throw new VideoFrameError(
        `"${source.filename}" is ${source.sizeInBytes} bytes. Cloudflare Media Transformations accepts videos up to ${MAX_INPUT_BYTES} bytes.`,
      )
    }

    const mediaBinding = typeof binding === 'function' ? await binding() : binding
    const input = mediaBinding.input(await source.streamFile({ signal }))
    const output: CloudflareMediaOutputOptions = {
      format: 'jpg',
      mode: 'frame',
      // The binding takes a time such as '2s'. Rounding down keeps the frame at or before the time.
      time: `${Math.floor(atSecond)}s`,
    }

    let response: Response

    try {
      const result =
        width === undefined
          ? input.output(output)
          : input.transform({ fit: 'scale-down', width }).output(output)

      response = await result.response()
    } catch (err) {
      throw isMediaError(err)
        ? new VideoFrameError(`Cloudflare cannot take a frame from "${source.filename}"`, {
            cause: err,
          })
        : err
    }

    if (!response.ok) {
      throw new VideoFrameError(
        `Cloudflare cannot take a frame from "${source.filename}": HTTP ${response.status}`,
      )
    }

    return new File(
      [new Uint8Array(await response.arrayBuffer())],
      getPosterFilename({ extension: 'jpg', filename: source.filename }),
      { type: 'image/jpeg' },
    )
  },
  probe: async ({ signal, source }) => {
    const durationInSeconds = await readMp4Duration({ signal, source })

    return durationInSeconds === undefined ? {} : { durationInSeconds }
  },
})

/**
 * The binding throws a `MediaError`, which has a numeric `code`, for input it cannot use or
 * invalid options. Cloudflare does not document the codes, so every `MediaError` means "no poster".
 */
function isMediaError(err: unknown): boolean {
  return err instanceof Error && typeof (err as { code?: unknown }).code === 'number'
}
