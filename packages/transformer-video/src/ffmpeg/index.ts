import type { FileSource } from 'payload'

import type { VideoEngine } from '../types.js'

import { getPosterFilename } from '../getPosterFilename.js'
import { VideoFrameError } from '../VideoFrameError.js'
import { createConcurrencyLimit } from './createConcurrencyLimit.js'
import { runBinary } from './runBinary.js'
import { serveFileSource } from './serveFileSource.js'

/**
 * By default ffmpeg and ffprobe read up to 5 MB from the start of the file to detect the streams.
 * Most containers describe their streams in a header (in MP4, the `moov` index), so a smaller probe
 * is enough and saves most of the reads. Values are bytes and microseconds.
 */
const PROBE_ARGS = ['-probesize', '1000000', '-analyzeduration', '1000000']

export type FfmpegEngineArgs = {
  /** @default 'ffmpeg' (found on the `PATH`) */
  ffmpegPath?: string
  /** @default 'ffprobe' (found on the `PATH`) */
  ffprobePath?: string
  /**
   * The most ffmpeg and ffprobe processes that run at once, for all uploads. The others wait.
   * @default 2
   */
  maxConcurrentRuns?: number
  /**
   * JPEG quality, from 2 (best) to 31 (smallest).
   * @default 2
   */
  quality?: number
  /**
   * The longest time one ffmpeg or ffprobe run can take. A longer run is stopped, and the upload
   * gets no poster.
   * @default 30000
   */
  timeoutInMs?: number
}

/**
 * Reads the video with the ffmpeg and ffprobe binaries. For Node hosts only: it starts child
 * processes. The binaries read the video over a local HTTP server with byte ranges, so they read
 * only the parts they need, not the whole file.
 */
export const ffmpegEngine = ({
  ffmpegPath = 'ffmpeg',
  ffprobePath = 'ffprobe',
  maxConcurrentRuns = 2,
  quality = 2,
  timeoutInMs = 30_000,
}: FfmpegEngineArgs = {}): VideoEngine => {
  assertPositiveInteger({ name: 'maxConcurrentRuns', value: maxConcurrentRuns })
  assertPositiveInteger({ name: 'timeoutInMs', value: timeoutInMs })

  const limit = createConcurrencyLimit({ maxConcurrent: maxConcurrentRuns })

  /** Waits for a free slot, serves the source to the binary, and runs it. */
  const runOnSource = ({
    args,
    binaryPath,
    signal,
    source,
  }: {
    args: (inputURL: string) => string[]
    binaryPath: string
    signal: AbortSignal
    source: FileSource
  }): Promise<Buffer> =>
    limit({
      run: async () => {
        const served = await serveFileSource({ source })

        try {
          return await runBinary({ args: args(served.url), binaryPath, signal, timeoutInMs })
        } catch (err) {
          // A storage error shows up in ffmpeg only as a failed read. Report the real error, so
          // the upload fails and is not skipped as "cannot read this video".
          throw served.getSourceError() ?? err
        } finally {
          await served.close()
        }
      },
      signal,
    })

  return {
    extractFrame: async ({ atSecond, signal, source, width }) => {
      const frame = await runOnSource({
        args: (inputURL) => [
          '-hide_banner',
          '-loglevel',
          'error',
          ...PROBE_ARGS,
          // Use the keyframe at or before the time, not the exact frame: decoding forward to the
          // exact frame reads every frame between them, which can be megabytes.
          '-noaccurate_seek',
          // One decoder thread: with frame threading, the decoder reads several frames ahead before
          // it gives back the first one.
          '-threads',
          '1',
          '-ss',
          String(atSecond),
          '-i',
          inputURL,
          // Only the first video stream: no audio or subtitle packets to read and decode.
          '-map',
          '0:v:0',
          '-an',
          '-sn',
          '-dn',
          // Scale down to `width`, never up. A height of -2 keeps the aspect ratio.
          ...(width === undefined ? [] : ['-vf', `scale='min(iw,${width})':-2`]),
          '-frames:v',
          '1',
          '-f',
          'image2',
          '-c:v',
          'mjpeg',
          '-q:v',
          String(quality),
          'pipe:1',
        ],
        binaryPath: ffmpegPath,
        signal,
        source,
      })

      if (frame.byteLength === 0) {
        throw new VideoFrameError(`ffmpeg found no frame at ${atSecond}s in "${source.filename}"`)
      }

      return new File(
        [new Uint8Array(frame)],
        getPosterFilename({ extension: 'jpg', filename: source.filename }),
        { type: 'image/jpeg' },
      )
    },
    probe: async ({ signal, source }) => {
      const output = await runOnSource({
        args: (inputURL) => [
          '-v',
          'error',
          ...PROBE_ARGS,
          '-show_entries',
          'format=duration',
          '-of',
          'default=noprint_wrappers=1:nokey=1',
          inputURL,
        ],
        binaryPath: ffprobePath,
        signal,
        source,
      })

      const durationInSeconds = parseFloat(output.toString('utf8').trim())

      return Number.isFinite(durationInSeconds) && durationInSeconds > 0
        ? { durationInSeconds }
        : {}
    },
  }
}

function assertPositiveInteger({ name, value }: { name: string; value: number }): void {
  if (!Number.isInteger(value) || value < 1) {
    throw new Error(
      `ffmpegEngine: ${name} must be a whole number from 1. Received ${JSON.stringify(value)}.`,
    )
  }
}
