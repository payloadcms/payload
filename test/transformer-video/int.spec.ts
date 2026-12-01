import { spawnSync } from 'child_process'
import path from 'path'
import { getFileByPath } from 'payload'
import { fileURLToPath } from 'url'
import { expect } from 'vitest'

import { test } from '../__helpers/int/vitest.js'
import { mediaSlug } from './shared.js'

const dirname = path.dirname(fileURLToPath(import.meta.url))
const videoPath = path.resolve(dirname, '../uploads/christmas-mariachi-in-guadalajara.mp4')
const imagePath = path.resolve(dirname, '../uploads/image.png')
const shouldSkipFfmpegTests = process.env.PAYLOAD_SKIP_FFMPEG_TESTS === 'true'
const hasFfmpeg =
  spawnSync('ffmpeg', ['-version']).status === 0 && spawnSync('ffprobe', ['-version']).status === 0

if (!hasFfmpeg && !shouldSkipFfmpegTests) {
  throw new Error(
    'These tests need ffmpeg and ffprobe on the PATH. Install them (macOS: `brew install ffmpeg`), or set PAYLOAD_SKIP_FFMPEG_TESTS=true to skip them.',
  )
}

test.suite('Video transformer', { config: './config.ts' }, () => {
  test.skipIf(shouldSkipFfmpegTests)(
    'should store a JPEG poster at the configured width for a video upload',
    async ({ payload }) => {
      const doc = await payload.create({
        collection: mediaSlug,
        data: {},
        file: await getFileByPath(videoPath),
        overrideAccess: true,
      })

      expect(doc.mimeType).toBe('video/mp4')
      // The fixture is 1080 x 1080. The collection asks for a poster 320 pixels wide.
      expect(doc.variants?.poster).toMatchObject({
        height: 320,
        mimeType: 'image/jpeg',
        width: 320,
      })
      expect(doc.variants?.poster?.filename).toMatch(/\.jpg$/)
    },
  )

  test.skipIf(shouldSkipFfmpegTests)(
    'should not make Sharp sizes for a video',
    async ({ payload }) => {
      const doc = await payload.create({
        collection: mediaSlug,
        data: {},
        file: await getFileByPath(videoPath),
        overrideAccess: true,
      })

      expect(doc.variants?.thumbnail).toMatchObject({ filename: null })
    },
  )

  test.skipIf(shouldSkipFfmpegTests)(
    'should use the poster as the thumbnail URL of a video',
    async ({ payload }) => {
      const doc = await payload.create({
        collection: mediaSlug,
        data: {},
        file: await getFileByPath(videoPath),
        overrideAccess: true,
      })

      expect(doc.variants?.poster?.url).toEqual(expect.any(String))
      expect(doc.thumbnailURL).toBe(doc.variants?.poster?.url)
    },
  )

  test('should keep Sharp sizes and no poster for an image upload', async ({ payload }) => {
    const doc = await payload.create({
      collection: mediaSlug,
      data: {},
      file: await getFileByPath(imagePath),
      overrideAccess: true,
    })

    expect(doc.variants?.thumbnail?.mimeType).toBe('image/png')
    expect(doc.variants?.poster).toMatchObject({ filename: null })
    expect(doc.thumbnailURL).toBeNull()
  })
})
