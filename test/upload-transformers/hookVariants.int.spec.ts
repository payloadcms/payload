import fs from 'fs'
import path from 'path'
import { getFileByPath, TransformerContractError } from 'payload'
import { fileURLToPath } from 'url'
import { expect, vi } from 'vitest'

import { test } from '../__helpers/int/vitest.js'
import {
  noLocalStorageStoredFiles,
  readFramesVariantPng,
  recordedImageStageFileTypes,
  recordedImageStageOptions,
  recordedPosterOptions,
  recordedPosterSignals,
  recordedSquarePosterFocalPoints,
  recordedStageVariantNames,
  recordedSvgThumbnailReads,
  recordedVideoOnlyStageFileTypes,
  recordedWatermarkRuns,
  resetHookVariantRecords,
  stageOwnerCanTransformCalls,
  svgStamp,
  toFocalPointMarker,
} from './hookVariantFixtures.js'
import {
  hookVariantMediaSlug,
  imageHookMediaSlug,
  noLocalStorageHookVariantMediaSlug,
  variantMediaSlug,
  versionedHookVariantMediaSlug,
} from './shared.js'

const dirname = path.dirname(fileURLToPath(import.meta.url))
const videoPath = path.resolve(dirname, '../uploads/christmas-mariachi-in-guadalajara.mp4')
/** A one-frame WebM. No upload stage matches `video/webm`; only the `blur` hook owner does. */
const webmPath = path.resolve(dirname, 'clip.webm')
const imagePath = path.resolve(dirname, 'image.png')
const svgPath = path.resolve(dirname, '../uploads/image.svg')
const mediaDir = path.resolve(dirname, 'media')

const readStoredText = (filename?: null | string): string =>
  fs.readFileSync(path.resolve(mediaDir, filename as string), 'utf8')

const countStamps = (text: string): number => text.split(svgStamp).length - 1

// D1 allows 100 bound parameters per query, and an update of this collection binds every column twice
const replaceTestOptions: Parameters<typeof test.options>[1] = {
  db: (adapter) => adapter !== 'd1',
}

test.suite('Upload variants hook', { config: './config.ts' }, () => {
  test.afterEach(() => {
    resetHookVariantRecords()
  })

  test('should store the video thumbnail that the hook owner makes', async ({ payload }) => {
    const doc = await payload.create({
      collection: hookVariantMediaSlug,
      data: {},
      file: await getFileByPath(videoPath),
      overrideAccess: true,
    })

    expect(doc.variants?.thumbnail).toMatchObject({
      height: 1600,
      mimeType: 'image/png',
      width: 1600,
    })
    expect(doc.variants?.thumbnail?.filename).toEqual(expect.any(String))
  })

  test('should name a variant with the extension of its own type', async ({ payload }) => {
    const doc = await payload.create({
      collection: hookVariantMediaSlug,
      data: {},
      file: await getFileByPath(videoPath),
      overrideAccess: true,
    })

    expect(doc.filename).toMatch(/\.mp4$/)
    expect(doc.variants?.thumbnail?.mimeType).toBe('image/png')
    expect(doc.variants?.thumbnail?.filename).toMatch(/\.png$/)
  })

  test('should measure a variant image that the hook gives no size for', async ({ payload }) => {
    const doc = await payload.create({
      collection: hookVariantMediaSlug,
      data: { posterBehaviour: 'no-size' },
      file: await getFileByPath(videoPath),
      overrideAccess: true,
    })

    expect(doc.variants?.thumbnail).toMatchObject({ height: 1600, width: 1600 })
    expect(doc.variants?.thumbnail?.filename).toMatch(/-1600x1600\.png$/)
  })

  test('should save no size and a name without one for a variant that core cannot measure', async ({
    payload,
  }) => {
    const doc = await payload.create({
      collection: hookVariantMediaSlug,
      data: { posterBehaviour: 'pdf' },
      file: await getFileByPath(videoPath),
      overrideAccess: true,
    })

    expect(doc.variants?.thumbnail).toMatchObject({
      filename: 'christmas-mariachi-in-guadalajara-thumbnail.pdf',
      height: null,
      mimeType: 'application/pdf',
      width: null,
    })
  })

  test('should give a duplicated video its own thumbnail file', async ({ payload }) => {
    const source = await payload.create({
      collection: hookVariantMediaSlug,
      data: {},
      file: await getFileByPath(videoPath),
      overrideAccess: true,
    })

    const copy = await payload.duplicate({
      id: source.id,
      collection: hookVariantMediaSlug,
      overrideAccess: true,
    })

    const copyThumbnailFilename = copy.variants?.thumbnail?.filename

    expect(copyThumbnailFilename).toEqual(expect.any(String))
    expect(copyThumbnailFilename).not.toBe(source.variants?.thumbnail?.filename)
    expect(fs.existsSync(path.resolve(dirname, 'media', copyThumbnailFilename as string))).toBe(
      true,
    )
  })

  test('should combine the variants of two hook owners for one MIME type', async ({ payload }) => {
    const doc = await payload.create({
      collection: hookVariantMediaSlug,
      data: {},
      file: await getFileByPath(videoPath),
      overrideAccess: true,
    })

    expect(doc.variants?.thumbnail?.filename).toEqual(expect.any(String))
    expect(doc.variants?.blurhash?.filename).toEqual(expect.any(String))
  })

  test('should give variants with the same size and different bytes different names when local storage is off', async ({
    payload,
  }) => {
    const doc = await payload.create({
      collection: noLocalStorageHookVariantMediaSlug,
      data: {},
      file: await getFileByPath(videoPath),
      overrideAccess: true,
    })

    const frontFilename = doc.variants?.front?.filename
    const backFilename = doc.variants?.back?.filename

    expect(frontFilename).toBe('christmas-mariachi-in-guadalajara-1600x1600.png')
    expect(backFilename).toEqual(expect.any(String))
    expect(backFilename).not.toBe(frontFilename)

    const frontBytes = Buffer.from(
      await (await readFramesVariantPng({ variantName: 'front' })).arrayBuffer(),
    )
    const backBytes = Buffer.from(
      await (await readFramesVariantPng({ variantName: 'back' })).arrayBuffer(),
    )

    expect(noLocalStorageStoredFiles.get(frontFilename as string)?.equals(frontBytes)).toBe(true)
    expect(noLocalStorageStoredFiles.get(backFilename as string)?.equals(backBytes)).toBe(true)
  })

  test('should save a variant with no owner for the MIME type as null', async ({ payload }) => {
    const doc = await payload.create({
      collection: hookVariantMediaSlug,
      data: {},
      file: await getFileByPath(videoPath),
      overrideAccess: true,
    })

    expect(doc.variants?.card).toMatchObject({ filename: null, url: null })
  })

  test.options(
    'should not keep an old variant when an image is replaced by a video',
    replaceTestOptions,
    async ({ payload }) => {
      const image = await payload.create({
        collection: hookVariantMediaSlug,
        data: {},
        file: await getFileByPath(imagePath),
        overrideAccess: true,
      })

      expect(image.variants?.card?.filename).toEqual(expect.any(String))

      const video = await payload.update({
        id: image.id,
        collection: hookVariantMediaSlug,
        data: {},
        file: await getFileByPath(videoPath),
        overrideAccess: true,
      })

      expect(video.variants?.card).toMatchObject({ filename: null, url: null })
    },
  )

  test.options(
    'should not keep an old hook variant when a video is replaced by an image',
    replaceTestOptions,
    async ({ payload }) => {
      const video = await payload.create({
        collection: hookVariantMediaSlug,
        data: {},
        file: await getFileByPath(videoPath),
        overrideAccess: true,
      })

      expect(video.variants?.blurhash?.filename).toEqual(expect.any(String))

      const image = await payload.update({
        id: video.id,
        collection: hookVariantMediaSlug,
        data: {},
        file: await getFileByPath(imagePath),
        overrideAccess: true,
      })

      expect(image.variants).toMatchObject({
        blurhash: { filename: null, height: null, mimeType: null, url: null, width: null },
        card: { height: 300, mimeType: 'image/png', width: 300 },
        thumbnail: { height: 100, mimeType: 'image/png', width: 100 },
      })
    },
  )

  test.options(
    'should not keep old variants when no hook owner can transform the new video',
    replaceTestOptions,
    async ({ payload }) => {
      const image = await payload.create({
        collection: hookVariantMediaSlug,
        data: {},
        file: await getFileByPath(imagePath),
        overrideAccess: true,
      })

      expect(image.variants?.thumbnail?.filename).toEqual(expect.any(String))

      const video = await payload.update({
        id: image.id,
        collection: hookVariantMediaSlug,
        data: { blurBehaviour: 'ineligible', posterBehaviour: 'ineligible' },
        file: await getFileByPath(videoPath),
        overrideAccess: true,
      })

      expect(video.variants).toMatchObject({
        blurhash: { filename: null, url: null },
        card: { filename: null, url: null },
        thumbnail: { filename: null, url: null },
      })
    },
  )

  test.options(
    'should not keep old variants when an image is replaced by a WebM that no owner can transform',
    replaceTestOptions,
    async ({ payload }) => {
      const image = await payload.create({
        collection: hookVariantMediaSlug,
        data: {},
        file: await getFileByPath(imagePath),
        overrideAccess: true,
      })

      expect(image.variants?.thumbnail?.filename).toEqual(expect.any(String))

      const webm = await payload.update({
        id: image.id,
        collection: hookVariantMediaSlug,
        data: { blurBehaviour: 'ineligible', posterBehaviour: 'ineligible' },
        file: await getFileByPath(webmPath),
        overrideAccess: true,
      })

      expect(webm.mimeType).toBe('video/webm')
      expect(webm.variants).toMatchObject({
        blurhash: { filename: null, url: null },
        card: { filename: null, url: null },
        thumbnail: { filename: null, url: null },
      })
    },
  )

  test('should keep Sharp as the owner for images on the same collection', async ({ payload }) => {
    const doc = await payload.create({
      collection: hookVariantMediaSlug,
      data: {},
      file: await getFileByPath(imagePath),
      overrideAccess: true,
    })

    expect(doc.variants?.thumbnail).toMatchObject({ height: 100, width: 100 })
    expect(doc.variants?.card).toMatchObject({ height: 300, width: 300 })
  })

  test('should save a skipped variant as null and keep the upload', async ({ payload }) => {
    const doc = await payload.create({
      collection: hookVariantMediaSlug,
      data: { posterBehaviour: 'skip' },
      file: await getFileByPath(videoPath),
      overrideAccess: true,
    })

    expect(doc.mimeType).toBe('video/mp4')
    expect(doc.variants?.thumbnail).toMatchObject({ filename: null, url: null })
  })

  test('should fail the upload when the hook throws', async ({ payload }) => {
    await expect(
      payload.create({
        collection: hookVariantMediaSlug,
        data: { posterBehaviour: 'throw' },
        file: await getFileByPath(videoPath),
        overrideAccess: true,
      }),
    ).rejects.toMatchObject({ name: 'FileUploadError', status: 400 })
  })

  test('should store the hook variant when no upload stage matches the MIME type', async ({
    payload,
  }) => {
    const doc = await payload.create({
      collection: hookVariantMediaSlug,
      data: {},
      file: await getFileByPath(webmPath),
      overrideAccess: true,
    })

    expect(doc.mimeType).toBe('video/webm')
    expect(doc.variants?.blurhash).toMatchObject({ mimeType: 'image/png' })
    expect(doc.variants?.blurhash?.filename).toEqual(expect.any(String))
  })

  test('should save the variant as null when the hook owner cannot transform the file', async ({
    payload,
  }) => {
    const doc = await payload.create({
      collection: hookVariantMediaSlug,
      data: { posterBehaviour: 'ineligible' },
      file: await getFileByPath(videoPath),
      overrideAccess: true,
    })

    expect(recordedPosterOptions).toEqual([])
    expect(doc.variants?.thumbnail).toMatchObject({ filename: null, url: null })
  })

  test("should pass the options from the hook owner's canTransform to transformVariant", async ({
    payload,
  }) => {
    await payload.create({
      collection: hookVariantMediaSlug,
      data: {},
      file: await getFileByPath(videoPath),
      overrideAccess: true,
    })

    expect(recordedPosterOptions).toEqual([{ frame: 1 }])
  })

  test('should run an image-only stage on each PNG variant of a video', async ({ payload }) => {
    await payload.create({
      collection: hookVariantMediaSlug,
      data: {},
      file: await getFileByPath(videoPath),
      overrideAccess: true,
    })

    expect(recordedImageStageFileTypes).toEqual(['image/png', 'image/png'])
  })

  test("should not run an image-only stage on a variant when the stage's canTransform returns false", async ({
    payload,
  }) => {
    const doc = await payload.create({
      collection: hookVariantMediaSlug,
      data: { imageStageBehaviour: 'ineligible' },
      file: await getFileByPath(videoPath),
      overrideAccess: true,
    })

    expect(doc.variants?.thumbnail?.filename).toEqual(expect.any(String))
    expect(recordedImageStageFileTypes).toEqual([])
  })

  test("should pass the options from a later stage's canTransform for the variant's type", async ({
    payload,
  }) => {
    await payload.create({
      collection: hookVariantMediaSlug,
      data: {},
      file: await getFileByPath(videoPath),
      overrideAccess: true,
    })

    expect(recordedImageStageOptions).toEqual([
      { watermark: 'image/png' },
      { watermark: 'image/png' },
    ])
  })

  test('should store the variant that a hook owner makes for an image type that Sharp does not claim', async ({
    payload,
  }) => {
    const doc = await payload.create({
      collection: hookVariantMediaSlug,
      data: {},
      file: await getFileByPath(svgPath),
      overrideAccess: true,
    })

    expect(doc.mimeType).toBe('image/svg+xml')
    expect(doc.variants?.thumbnail).toMatchObject({
      height: 1600,
      mimeType: 'image/png',
      width: 1600,
    })
    expect(fs.existsSync(path.resolve(mediaDir, doc.variants?.thumbnail?.filename as string))).toBe(
      true,
    )
  })

  test('should give the hook the staged main file as source, and run the stage once on a variant made from originalSource', async ({
    payload,
  }) => {
    const doc = await payload.create({
      collection: hookVariantMediaSlug,
      data: { stampSvg: true },
      file: await getFileByPath(svgPath),
      overrideAccess: true,
    })

    expect(recordedSvgThumbnailReads).toHaveLength(1)
    expect(countStamps(recordedSvgThumbnailReads[0]!.source)).toBe(1)
    expect(countStamps(recordedSvgThumbnailReads[0]!.originalSource)).toBe(0)
    expect(countStamps(readStoredText(doc.filename))).toBe(1)
    expect(doc.variants?.thumbnail?.mimeType).toBe('image/svg+xml')
    expect(countStamps(readStoredText(doc.variants?.thumbnail?.filename))).toBe(1)
  })

  test('should name a variant of a type the bytes do not show with the extension of its file name', async ({
    payload,
  }) => {
    const doc = await payload.create({
      collection: hookVariantMediaSlug,
      data: { posterBehaviour: 'svg' },
      file: await getFileByPath(videoPath),
      overrideAccess: true,
    })

    expect(doc.variants?.thumbnail?.mimeType).toBe('image/svg+xml')
    expect(doc.variants?.thumbnail?.filename).toMatch(/\.svg$/)
  })

  test('should save a variant SVG that starts with an XML declaration as an SVG', async ({
    payload,
  }) => {
    const doc = await payload.create({
      collection: hookVariantMediaSlug,
      data: { posterBehaviour: 'svg-with-xml-declaration' },
      file: await getFileByPath(videoPath),
      overrideAccess: true,
    })

    expect(doc.variants?.thumbnail?.mimeType).toBe('image/svg+xml')
    expect(doc.variants?.thumbnail?.filename).toMatch(/\.svg$/)
  })

  test('should name a variant of a type the bytes do not show with the extension of its MIME type', async ({
    payload,
  }) => {
    const doc = await payload.create({
      collection: hookVariantMediaSlug,
      data: { posterBehaviour: 'svg-without-extension' },
      file: await getFileByPath(videoPath),
      overrideAccess: true,
    })

    expect(doc.variants?.thumbnail?.mimeType).toBe('image/svg+xml')
    expect(doc.variants?.thumbnail?.filename).toMatch(/\.svg$/)
  })

  test('should fail the upload with a contract error that names the transformer when the hook returns no file', async ({
    payload,
  }) => {
    const result = payload.create({
      collection: hookVariantMediaSlug,
      data: { posterBehaviour: 'no-file' },
      file: await getFileByPath(videoPath),
      overrideAccess: true,
    })

    await expect(result).rejects.toThrow(TransformerContractError)
    await expect(result).rejects.toThrow(/"poster".*"thumbnail"/)
  })

  test("should pass the request's signal to the hook", async ({ payload }) => {
    const controller = new AbortController()

    await payload.create({
      collection: hookVariantMediaSlug,
      data: {},
      file: await getFileByPath(videoPath),
      overrideAccess: true,
      req: { signal: controller.signal },
    })

    expect(recordedPosterSignals).toHaveLength(1)
    expect(recordedPosterSignals[0]).toBe(controller.signal)
  })

  test('should restore the hook variant file of an earlier version', async ({ payload }) => {
    const created = await payload.create({
      collection: versionedHookVariantMediaSlug,
      data: {},
      file: await getFileByPath(videoPath),
      overrideAccess: true,
    })

    expect(created.variants?.thumbnail?.filename).toEqual(expect.any(String))

    const replaced = await payload.update({
      id: created.id,
      collection: versionedHookVariantMediaSlug,
      data: { posterBehaviour: 'skip' },
      file: await getFileByPath(videoPath),
      overrideAccess: true,
    })

    expect(replaced.variants?.thumbnail).toMatchObject({ filename: null })

    const { docs: versions } = await payload.findVersions({
      collection: versionedHookVariantMediaSlug,
      overrideAccess: true,
      pagination: false,
      where: { parent: { equals: created.id } },
    })
    const firstVersion = versions.find(({ version }) => version.variants?.thumbnail?.filename)!

    expect(firstVersion).toBeDefined()

    const restored = await payload.restoreVersion({
      id: String(firstVersion.id),
      collection: versionedHookVariantMediaSlug,
      overrideAccess: true,
    })

    expect(restored.variants?.thumbnail).toMatchObject({
      height: 1600,
      mimeType: 'image/png',
      width: 1600,
    })
    expect(
      fs.existsSync(path.resolve(mediaDir, restored.variants?.thumbnail?.filename as string)),
    ).toBe(true)
  })

  test('should store what the hook makes when a crop reset keeps the retained original', async ({
    payload,
    restClient,
  }) => {
    const created = await payload.create({
      collection: versionedHookVariantMediaSlug,
      data: {},
      file: await getFileByPath(videoPath),
      overrideAccess: true,
    })

    expect(created.variants?.thumbnail?.filename).toEqual(expect.any(String))

    const reset = await restClient.PATCH(`/${versionedHookVariantMediaSlug}/${created.id}`, {
      body: JSON.stringify({ posterBehaviour: 'skip' }),
      query: { uploadEdits: { crop: { height: 100, unit: '%', width: 100, x: 0, y: 0 } } },
    })

    expect(reset.status).toBe(200)

    const current = await payload.findByID({
      id: created.id,
      collection: versionedHookVariantMediaSlug,
      overrideAccess: true,
    })

    expect(recordedPosterOptions).toHaveLength(2)
    expect(current.filename).toBe(created.filename)
    expect(current.original?.filename).toBe(created.original?.filename)
    expect(current.variants?.thumbnail).toMatchObject({ filename: null })
  })

  test('should make a variant again when a focal point that it uses changes', async ({
    payload,
  }) => {
    const created = await payload.create({
      collection: versionedHookVariantMediaSlug,
      data: { posterBehaviour: 'focal-point' },
      file: await getFileByPath(videoPath),
      overrideAccess: true,
    })

    expect(readStoredText(created.variants?.square?.filename)).toContain(
      toFocalPointMarker({ x: 50, y: 50 }),
    )

    const updated = await payload.update({
      id: created.id,
      collection: versionedHookVariantMediaSlug,
      data: { _transforms: { focalPoint: { x: 20, y: 30 } } },
      overrideAccess: true,
    })

    expect(recordedSquarePosterFocalPoints).toEqual([
      { x: 50, y: 50 },
      { x: 20, y: 30 },
    ])
    expect(updated.original?.filename).toBe(created.original?.filename)
    expect(readStoredText(updated.variants?.square?.filename)).toContain(
      toFocalPointMarker({ x: 20, y: 30 }),
    )
  })

  test('should keep the stored variant when only a key that it does not use changes', async ({
    payload,
    restClient,
  }) => {
    const created = await payload.create({
      collection: versionedHookVariantMediaSlug,
      data: { posterBehaviour: 'focal-point' },
      file: await getFileByPath(videoPath),
      overrideAccess: true,
    })

    const cropped = await restClient.PATCH(`/${versionedHookVariantMediaSlug}/${created.id}`, {
      body: JSON.stringify({}),
      query: { uploadEdits: { crop: { height: 50, unit: '%', width: 50, x: 0, y: 0 } } },
    })

    expect(cropped.status).toBe(200)

    const current = await payload.findByID({
      id: created.id,
      collection: versionedHookVariantMediaSlug,
      overrideAccess: true,
    })

    // The crop rebuilds the file, so `thumbnail`, which declares no keys, is made again.
    expect(recordedPosterOptions).toHaveLength(2)
    expect(recordedSquarePosterFocalPoints).toHaveLength(1)
    expect(current.variants?.square).toEqual(created.variants?.square)
    expect(
      fs.existsSync(path.resolve(mediaDir, current.variants?.square?.filename as string)),
    ).toBe(true)
  })

  test('should keep a variant that uses only the focal point when a saved crop changes', async ({
    payload,
  }) => {
    const created = await payload.create({
      collection: versionedHookVariantMediaSlug,
      data: { posterBehaviour: 'focal-point' },
      file: await getFileByPath(svgPath),
      overrideAccess: true,
    })

    expect(created.variants?.square?.filename).toEqual(expect.any(String))

    // A video has no size to crop, so the crop is sent for an SVG.
    const updated = await payload.update({
      id: created.id,
      collection: versionedHookVariantMediaSlug,
      data: { _transforms: { crop: { height: 10, width: 10, x: 0, y: 0 } } },
      overrideAccess: true,
    })

    expect(updated._transforms).toEqual({ crop: { height: 10, width: 10, x: 0, y: 0 } })
    expect(recordedSquarePosterFocalPoints).toHaveLength(1)
    expect(updated.variants?.square).toEqual(created.variants?.square)
  })

  test('should keep a variant that declares no keys when a focal point changes', async ({
    payload,
  }) => {
    const created = await payload.create({
      collection: versionedHookVariantMediaSlug,
      data: {},
      file: await getFileByPath(videoPath),
      overrideAccess: true,
    })

    const updated = await payload.update({
      id: created.id,
      collection: versionedHookVariantMediaSlug,
      data: { _transforms: { focalPoint: { x: 20, y: 30 } } },
      overrideAccess: true,
    })

    expect(recordedPosterOptions).toHaveLength(1)
    expect(updated.variants?.thumbnail?.filename).toBe(created.variants?.thumbnail?.filename)
  })

  test('should not run a stage for videos on a PNG variant', async ({ payload }) => {
    await payload.create({
      collection: hookVariantMediaSlug,
      data: {},
      file: await getFileByPath(videoPath),
      overrideAccess: true,
    })

    expect(recordedVideoOnlyStageFileTypes).toEqual(['video/mp4'])
  })

  test('should call canTransform once for a main-file stage that also makes variants with the hook', async ({
    payload,
  }) => {
    const doc = await payload.create({
      collection: hookVariantMediaSlug,
      data: { hasStageOwner: true },
      file: await getFileByPath(videoPath),
      overrideAccess: true,
    })

    expect(doc.variants?.preview?.filename).toEqual(expect.any(String))
    expect(stageOwnerCanTransformCalls.count).toBe(1)
  })

  test('should log the error when the hook throws', async ({ payload }) => {
    const loggedError = vi.spyOn(payload.logger, 'error')

    try {
      await expect(
        payload.create({
          collection: hookVariantMediaSlug,
          data: { posterBehaviour: 'throw' },
          file: await getFileByPath(videoPath),
          overrideAccess: true,
        }),
      ).rejects.toMatchObject({ name: 'FileUploadError' })

      expect(loggedError).toHaveBeenCalledWith(
        expect.objectContaining({ message: 'poster: cannot read this video' }),
      )
    } finally {
      loggedError.mockRestore()
    }
  })

  test('should give a later stage no variant name for the main file and the name in each variant run', async ({
    payload,
  }) => {
    await payload.create({
      collection: hookVariantMediaSlug,
      data: {},
      file: await getFileByPath(videoPath),
      overrideAccess: true,
    })

    // The video main file, then the `poster` owner's thumbnail, then the `blur` owner's blurhash.
    expect(recordedStageVariantNames).toEqual([undefined, 'thumbnail', 'blurhash'])
  })

  test('should run a stage listed before Sharp on each variant after Sharp makes it', async ({
    payload,
  }) => {
    await payload.create({
      collection: variantMediaSlug,
      context: { isWatermarkStageEnabled: true },
      data: {},
      file: await getFileByPath(imagePath),
      overrideAccess: true,
    })

    // The main file at the original's size, then the 100 x 100 thumbnail that Sharp made. The stage
    // returned no options, so it gets none in either run.
    expect(recordedWatermarkRuns).toEqual([
      { height: 1600, options: undefined, type: 'image/png', width: 1600 },
      { height: 100, options: undefined, type: 'image/png', width: 100 },
    ])
  })

  test('should fail the upload when a stage returns complete before the Sharp stage that applies the saved crop', async ({
    payload,
  }) => {
    await expect(
      payload.create({
        collection: variantMediaSlug,
        context: { isWatermarkStageComplete: true, isWatermarkStageEnabled: true },
        data: { _transforms: { crop: { height: 20, width: 30, x: 0, y: 0 } } },
        file: await getFileByPath(imagePath),
        overrideAccess: true,
      }),
    ).rejects.toMatchObject({
      data: {
        errors: [
          expect.objectContaining({
            message:
              'The "watermark-stage" transformer returned complete, so the "sharp-variants" transformer, which applies this key, did not run.',
            path: '_transforms.crop',
          }),
        ],
      },
      status: 400,
    })
  })

  test("should run an image hook owner next to the first Sharp instance, and not crop the owner's variant with Sharp", async ({
    payload,
  }) => {
    // No Sharp instance lists the collection, so the first one runs on it. The saved crop gives it
    // work.
    const doc = await payload.create({
      collection: imageHookMediaSlug,
      data: { _transforms: { crop: { height: 20, width: 30, x: 0, y: 0 } } },
      file: await getFileByPath(imagePath),
      overrideAccess: true,
    })

    // `image-blurhash` makes a 1600 x 1600 PNG. Sharp's main-file stage runs on it as a later
    // stage, and leaves it as it is, because the crop belongs to the main file.
    expect(doc).toMatchObject({ height: 20, width: 30 })
    expect(doc.variants?.blurhash).toMatchObject({
      filename: expect.any(String),
      height: 1600,
      width: 1600,
    })
  })
})
