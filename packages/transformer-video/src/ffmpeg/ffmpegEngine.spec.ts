import { spawnSync } from 'child_process'
import fs from 'fs/promises'
import os from 'os'
import path from 'path'
import { fileURLToPath } from 'url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { createCountingSource } from '../__tests__/createCountingSource.js'
import { VideoFrameError } from '../VideoFrameError.js'
import { ffmpegEngine } from './index.js'

const dirname = path.dirname(fileURLToPath(import.meta.url))
const videoPath = path.resolve(
  dirname,
  '../../../../test/uploads/christmas-mariachi-in-guadalajara.mp4',
)

const shouldSkipFfmpegTests = process.env.PAYLOAD_SKIP_FFMPEG_TESTS === 'true'
const hasFfmpeg =
  spawnSync('ffmpeg', ['-version']).status === 0 && spawnSync('ffprobe', ['-version']).status === 0

if (!hasFfmpeg && !shouldSkipFfmpegTests) {
  throw new Error(
    'These tests need ffmpeg and ffprobe on the PATH. Install them (macOS: `brew install ffmpeg`), or set PAYLOAD_SKIP_FFMPEG_TESTS=true to skip them.',
  )
}

const neverAborted = new AbortController().signal

const readVideo = async () => new Uint8Array(await fs.readFile(videoPath))

/** Reads the width of an image with ffprobe. */
const probeImageWidth = async (file: File): Promise<number> => {
  const result = spawnSync(
    'ffprobe',
    ['-v', 'error', '-show_entries', 'stream=width', '-of', 'csv=p=0', '-i', 'pipe:0'],
    { input: Buffer.from(await file.arrayBuffer()) },
  )

  return Number(result.stdout.toString('utf8').trim())
}

describe('ffmpegEngine with fake binaries', () => {
  let tempDir: string
  let slowProbePath: string
  let hangingProbePath: string

  beforeAll(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'transformer-video-bin-'))
    slowProbePath = path.join(tempDir, 'slow-ffprobe')
    hangingProbePath = path.join(tempDir, 'hanging-ffprobe')
    await fs.writeFile(slowProbePath, '#!/bin/sh\nsleep 0.3\necho 5\n', { mode: 0o755 })
    await fs.writeFile(hangingProbePath, '#!/bin/sh\nsleep 10\n', { mode: 0o755 })
  })

  afterAll(async () => {
    await fs.rm(tempDir, { force: true, recursive: true })
  })

  it('should treat a run that takes too long as a video it cannot read', async () => {
    const startedAt = Date.now()

    const result = ffmpegEngine({ ffprobePath: hangingProbePath, timeoutInMs: 200 }).probe({
      signal: neverAborted,
      source: createCountingSource({
        bytes: new Uint8Array(16),
        filename: 'clip.mp4',
        mimeType: 'video/mp4',
      }).source,
    })

    await expect(result).rejects.toBeInstanceOf(VideoFrameError)
    await expect(result).rejects.toThrow(/timed out after 200 ms/)
    expect(Date.now() - startedAt).toBeLessThan(5_000)
  })

  it('should run at most maxConcurrentRuns binaries at once', async () => {
    const engine = ffmpegEngine({ ffprobePath: slowProbePath, maxConcurrentRuns: 1 })
    const startedAt = Date.now()

    const probes = await Promise.all(
      [1, 2, 3].map(() =>
        engine.probe({
          signal: neverAborted,
          source: createCountingSource({
            bytes: new Uint8Array(16),
            filename: 'clip.mp4',
            mimeType: 'video/mp4',
          }).source,
        }),
      ),
    )

    expect(probes).toEqual([
      { durationInSeconds: 5 },
      { durationInSeconds: 5 },
      { durationInSeconds: 5 },
    ])
    // Each run takes 0.3 s. One at a time, three runs take at least 0.9 s.
    expect(Date.now() - startedAt).toBeGreaterThanOrEqual(850)
  })

  it('should throw a plain error when the binary is missing', async () => {
    const result = ffmpegEngine({ ffprobePath: 'ffprobe-missing' }).probe({
      signal: neverAborted,
      source: createCountingSource({
        bytes: new Uint8Array(16),
        filename: 'clip.mp4',
        mimeType: 'video/mp4',
      }).source,
    })

    await expect(result).rejects.toThrow(/ffprobe-missing/)
    await expect(result).rejects.not.toBeInstanceOf(VideoFrameError)
  })
})

describe.skipIf(shouldSkipFfmpegTests)('ffmpegEngine', () => {
  let tempDir: string
  /** The fixture played 14 times (about 125 MB), with its index (`moov`) at the end. */
  let longPath: string
  /** The same long video, with its index moved to the start of the file. */
  let longFaststartPath: string

  beforeAll(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'transformer-video-spec-'))
    longPath = path.join(tempDir, 'long.mp4')
    longFaststartPath = path.join(tempDir, 'long-faststart.mp4')
    spawnSync('ffmpeg', [
      '-v',
      'error',
      '-stream_loop',
      '13',
      '-i',
      videoPath,
      '-c',
      'copy',
      longPath,
    ])
    spawnSync('ffmpeg', [
      '-v',
      'error',
      '-i',
      longPath,
      '-c',
      'copy',
      '-movflags',
      '+faststart',
      longFaststartPath,
    ])
  })

  afterAll(async () => {
    await fs.rm(tempDir, { force: true, recursive: true })
  })

  it('should probe the duration of a video', async () => {
    const probe = await ffmpegEngine().probe({
      signal: neverAborted,
      source: createCountingSource({
        bytes: await readVideo(),
        filename: 'clip.mp4',
        mimeType: 'video/mp4',
      }).source,
    })

    expect(probe.durationInSeconds).toBeCloseTo(6.229, 2)
  })

  it.each([
    ['at the end', () => longPath],
    ['at the start', () => longFaststartPath],
  ])('should read only a small part of a long video with its index %s', async (_, getPath) => {
    const bytes = new Uint8Array(await fs.readFile(getPath()))
    const { reads, source } = createCountingSource({
      bytes,
      filename: 'clip.mp4',
      mimeType: 'video/mp4',
    })
    const engine = ffmpegEngine()

    const { durationInSeconds } = await engine.probe({ signal: neverAborted, source })
    const file = await engine.extractFrame({
      atSecond: durationInSeconds! / 2,
      signal: neverAborted,
      source,
    })

    expect(file.type).toBe('image/jpeg')
    expect(reads.bytes).toBeLessThan(bytes.byteLength / 10)
  })

  it('should stop when the signal is aborted', async () => {
    const controller = new AbortController()

    controller.abort()

    await expect(
      ffmpegEngine().extractFrame({
        atSecond: 1,
        signal: controller.signal,
        source: createCountingSource({
          bytes: await readVideo(),
          filename: 'clip.mp4',
          mimeType: 'video/mp4',
        }).source,
      }),
    ).rejects.toThrow(/abort/i)
  })

  it('should extract one JPEG frame from a video at its own size', async () => {
    const file = await ffmpegEngine().extractFrame({
      atSecond: 3,
      signal: neverAborted,
      source: createCountingSource({
        bytes: await readVideo(),
        filename: 'clip.mp4',
        mimeType: 'video/mp4',
      }).source,
    })

    const header = new Uint8Array(await file.arrayBuffer()).subarray(0, 3)

    expect(file.type).toBe('image/jpeg')
    expect(file.name).toBe('clip.jpg')
    expect([...header]).toEqual([0xff, 0xd8, 0xff])
    expect(await probeImageWidth(file)).toBe(1080)
  })

  it('should scale the frame down to the width, and never up', async () => {
    const bytes = await readVideo()
    const extract = (width: number) =>
      ffmpegEngine().extractFrame({
        atSecond: 3,
        signal: neverAborted,
        source: createCountingSource({ bytes, filename: 'clip.mp4', mimeType: 'video/mp4' }).source,
        width,
      })

    expect(await probeImageWidth(await extract(320))).toBe(320)
    expect(await probeImageWidth(await extract(4000))).toBe(1080)
  })

  it('should throw a VideoFrameError for a file that is not a video', async () => {
    const source = createCountingSource({
      bytes: new TextEncoder().encode('not a video'),
      filename: 'broken.mp4',
      mimeType: 'video/mp4',
    }).source

    await expect(ffmpegEngine().probe({ signal: neverAborted, source })).rejects.toBeInstanceOf(
      VideoFrameError,
    )
    await expect(
      ffmpegEngine().extractFrame({ atSecond: 0, signal: neverAborted, source }),
    ).rejects.toBeInstanceOf(VideoFrameError)
  })
})
