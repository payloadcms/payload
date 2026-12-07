import type { FileSource, TransformVariantResult, UploadTransformer } from 'payload'

import fs from 'fs/promises'
import path from 'path'
import { registerUploadVariants } from 'payload'
import sharp from 'sharp'
import { fileURLToPath } from 'url'

import {
  convertedVariantMediaSlug,
  hookVariantMediaSlug,
  imageHookMediaSlug,
  noLocalStorageHookVariantMediaSlug,
  variantMediaSlug,
  versionedHookVariantMediaSlug,
} from './shared.js'

const dirname = path.dirname(fileURLToPath(import.meta.url))

type FocalPoint = { x: number; y: number }

/** The MIME type of each file the image-only recording stage saw, in order. */
export const recordedImageStageFileTypes: string[] = []

/** The `options` each image-only recording stage call got, in order. */
export const recordedImageStageOptions: unknown[] = []

/** The MIME type of each file the video-only recording stage saw, in order. */
export const recordedVideoOnlyStageFileTypes: string[] = []

/**
 * The `variantName` of each run of the two recording stages, in order. `undefined` is the main
 * file.
 */
export const recordedStageVariantNames: (string | undefined)[] = []

/** The `options` each `poster` hook call got, in order. */
export const recordedPosterOptions: unknown[] = []

/** The `signal` each `poster` hook call got, in order. */
export const recordedPosterSignals: AbortSignal[] = []

/** The focal point each `square-poster` hook call read from `doc._transforms`, in order. */
export const recordedSquarePosterFocalPoints: FocalPoint[] = []

/** What each `svg-thumbnail` hook call read from `source` and from `originalSource`, in order. */
export const recordedSvgThumbnailReads: { originalSource: string; source: string }[] = []

/** How many times the `stage-owner` transformer's `canTransform` ran for an upload. */
export const stageOwnerCanTransformCalls = { count: 0 }

/** The size and `options` of each file the watermark stage got, in order. */
export const recordedWatermarkRuns: {
  height?: number
  options: unknown
  type: string
  width?: number
}[] = []

/**
 * The variant files of each `no-local-storage-hook-variant-media` upload, by file name, as a
 * storage adapter stores them. A later file with the same name replaces the earlier one.
 */
export const noLocalStorageStoredFiles = new Map<string, Buffer>()

/** The marker that `svgStampStage` adds to the end of each SVG it gets. */
export const svgStamp = '<!-- svg-stamp-stage -->'

export const resetHookVariantRecords = (): void => {
  recordedImageStageFileTypes.length = 0
  recordedImageStageOptions.length = 0
  recordedVideoOnlyStageFileTypes.length = 0
  recordedStageVariantNames.length = 0
  recordedPosterOptions.length = 0
  recordedPosterSignals.length = 0
  recordedSquarePosterFocalPoints.length = 0
  recordedSvgThumbnailReads.length = 0
  stageOwnerCanTransformCalls.count = 0
  recordedWatermarkRuns.length = 0
  noLocalStorageStoredFiles.clear()
}

const readFixturePng = async () =>
  new File([await fs.readFile(path.resolve(dirname, 'image.png'))], 'frame.png', {
    type: 'image/png',
  })

/** The text that `readFocalPointPng` adds to the end of the PNG for a focal point. */
export const toFocalPointMarker = ({ x, y }: FocalPoint): string => `focal-point:${x},${y}`

/** The fixture PNG with a focal point at the end. */
const readFocalPointPng = async ({ focalPoint }: { focalPoint: FocalPoint }) =>
  new File(
    [await fs.readFile(path.resolve(dirname, 'image.png')), toFocalPointMarker(focalPoint)],
    'frame.png',
    { type: 'image/png' },
  )

/** A file type that core cannot measure. */
const readFixturePdf = async () =>
  new File([await fs.readFile(path.resolve(dirname, '../uploads/test-pdf.pdf'))], 'frame.pdf', {
    type: 'application/pdf',
  })

/**
 * An SVG. `file-type` cannot find its type from the bytes, or it finds `application/xml` when
 * `hasXmlDeclaration` makes the file start with `<?xml`, as most Inkscape and Illustrator exports do.
 */
const readFixtureSvg = async ({
  hasXmlDeclaration = false,
  name,
}: {
  hasXmlDeclaration?: boolean
  name: string
}) =>
  new File(
    [
      await fs.readFile(
        path.resolve(dirname, `../uploads/${hasXmlDeclaration ? 'svgWithXml.svg' : 'image.svg'}`),
      ),
    ],
    name,
    { type: 'image/svg+xml' },
  )

const readText = async (source: FileSource): Promise<string> =>
  new Response(await source.streamFile()).text()

const isHookVariantMedia = ({ collectionSlug }: { collectionSlug: string }) =>
  collectionSlug === hookVariantMediaSlug

/** The `poster` variants, registered on each collection that tests them. */
const posterVariants = { variants: [{ name: 'thumbnail' }] }

/**
 * Makes `thumbnail` for videos. `posterBehaviour` on the document picks the result, so one
 * fixture covers ineligible, complete, skip and throw, a PNG with no size, a PDF, an SVG with
 * and without an extension in its name, an SVG that starts with an XML declaration, and a result
 * with no file. `thumbnail` declares no `usesTransformKeys`.
 */
export const posterTransformer: UploadTransformer = {
  slug: 'poster',
  mimeTypes: ['video/mp4'],
  canTransform: ({ doc }) =>
    doc.posterBehaviour === 'ineligible' ? false : { canTransform: true, options: { frame: 1 } },
  init: (config) =>
    registerUploadVariants({
      collections: {
        [hookVariantMediaSlug]: posterVariants,
        [versionedHookVariantMediaSlug]: posterVariants,
      },
      config,
      transformerSlug: 'poster',
    }),
  transformVariant: async ({ doc, options, signal }) => {
    recordedPosterOptions.push(options)
    recordedPosterSignals.push(signal)

    if (doc.posterBehaviour === 'skip') {
      return { status: 'skip' }
    }

    if (doc.posterBehaviour === 'throw') {
      throw new Error('poster: cannot read this video')
    }

    if (doc.posterBehaviour === 'no-size') {
      return { file: await readFixturePng(), status: 'complete' }
    }

    if (doc.posterBehaviour === 'pdf') {
      return { file: await readFixturePdf(), status: 'complete' }
    }

    if (doc.posterBehaviour === 'svg') {
      return { file: await readFixtureSvg({ name: 'frame.svg' }), status: 'complete' }
    }

    if (doc.posterBehaviour === 'svg-with-xml-declaration') {
      return {
        file: await readFixtureSvg({ hasXmlDeclaration: true, name: 'frame.svg' }),
        status: 'complete',
      }
    }

    if (doc.posterBehaviour === 'svg-without-extension') {
      return { file: await readFixtureSvg({ name: 'frame' }), status: 'complete' }
    }

    if (doc.posterBehaviour === 'no-file') {
      // @ts-expect-error -- a hook written in JavaScript can break the contract, so core checks it.
      const resultWithNoFile: TransformVariantResult = { status: 'complete' }

      return resultWithNoFile
    }

    return { file: await readFixturePng(), height: 1600, status: 'complete', width: 1600 }
  },
}

/**
 * Makes `square` for videos and SVGs on the versioned collection when the document sets
 * `posterBehaviour: 'focal-point'`. `square` declares that it uses only `focalPoint`, and the hook
 * adds the saved focal point to the end of the PNG, as a smart crop would use it. Sharp does not
 * claim SVGs, so for an SVG this transformer is also the main-file stage that claims `crop`.
 */
export const squarePosterTransformer: UploadTransformer = {
  slug: 'square-poster',
  mimeTypes: ['image/svg+xml', 'video/mp4'],
  canTransform: ({ doc, mimeType }) =>
    doc.posterBehaviour === 'focal-point' &&
    (mimeType === 'image/svg+xml' ? { canTransform: true, handledTransformKeys: ['crop'] } : true),
  init: (config) =>
    registerUploadVariants({
      collections: {
        [versionedHookVariantMediaSlug]: {
          variants: [{ name: 'square', usesTransformKeys: ['focalPoint'] }],
        },
      },
      config,
      transformerSlug: 'square-poster',
    }),
  transformFile: () => Promise.resolve({ status: 'continue' }),
  transformVariant: async ({ doc }) => {
    const focalPoint: FocalPoint = doc._transforms?.focalPoint ?? { x: 50, y: 50 }

    recordedSquarePosterFocalPoints.push(focalPoint)

    return {
      file: await readFocalPointPng({ focalPoint }),
      height: 1600,
      status: 'complete',
      width: 1600,
    }
  },
}

/**
 * A second hook owner for videos, with a different variant name. `blurBehaviour: 'ineligible'`
 * on the document makes its `canTransform` return false.
 */
export const blurTransformer: UploadTransformer = {
  slug: 'blur',
  mimeTypes: ['video/*'],
  canTransform: ({ doc }) => doc.blurBehaviour !== 'ineligible',
  init: (config) =>
    registerUploadVariants({
      collections: { [hookVariantMediaSlug]: { variants: [{ name: 'blurhash' }] } },
      config,
      transformerSlug: 'blur',
    }),
  transformVariant: async () => ({
    file: await readFixturePng(),
    height: 1600,
    status: 'complete',
    width: 1600,
  }),
}

/**
 * Changes nothing in the main file, and makes `preview` for videos with the hook. It runs only
 * when the document sets `hasStageOwner`, and counts each `canTransform` call.
 */
export const stageAndHookOwnerTransformer: UploadTransformer = {
  slug: 'stage-owner',
  mimeTypes: ['video/mp4'],
  canTransform: (args) => {
    if (!isHookVariantMedia(args)) {
      return false
    }

    stageOwnerCanTransformCalls.count += 1

    return args.doc.hasStageOwner === true
  },
  init: (config) =>
    registerUploadVariants({
      collections: { [hookVariantMediaSlug]: { variants: [{ name: 'preview' }] } },
      config,
      transformerSlug: 'stage-owner',
    }),
  transformFile: () => Promise.resolve({ status: 'continue' }),
  transformVariant: async () => ({
    file: await readFixturePng(),
    height: 1600,
    status: 'complete',
    width: 1600,
  }),
}

/**
 * Makes `thumbnail` for SVG images, a type that Sharp does not claim, so it is the only owner of
 * that variant for SVGs. When the document sets `stampSvg`, it records what it reads from
 * `source` and `originalSource`, and returns a copy of `originalSource` as an SVG.
 */
export const svgThumbnailTransformer: UploadTransformer = {
  slug: 'svg-thumbnail',
  mimeTypes: ['image/svg+xml'],
  init: (config) =>
    registerUploadVariants({
      collections: { [hookVariantMediaSlug]: { variants: [{ name: 'thumbnail' }] } },
      config,
      transformerSlug: 'svg-thumbnail',
    }),
  transformVariant: async ({ doc, originalSource, source }) => {
    if (doc.stampSvg !== true) {
      return { file: await readFixturePng(), height: 1600, status: 'complete', width: 1600 }
    }

    const original = await readText(originalSource)

    recordedSvgThumbnailReads.push({ originalSource: original, source: await readText(source) })

    return {
      file: new File([original], 'thumbnail.svg', { type: 'image/svg+xml' }),
      status: 'complete',
    }
  },
}

/** Different bytes for each `frames` variant: the fixture PNG with the variant name at the end. */
export const readFramesVariantPng = async ({
  variantName,
}: {
  variantName: string
}): Promise<File> => {
  const png = await fs.readFile(path.resolve(dirname, 'image.png'))

  return new File([png, variantName], 'frame.png', { type: 'image/png' })
}

/**
 * Makes `front` and `back` for videos with the hook. They have the same size and different bytes,
 * so their default names are the same.
 */
export const framesTransformer: UploadTransformer = {
  slug: 'frames',
  mimeTypes: ['video/*'],
  init: (config) =>
    registerUploadVariants({
      collections: {
        [noLocalStorageHookVariantMediaSlug]: {
          variants: [{ name: 'front' }, { name: 'back' }],
        },
      },
      config,
      transformerSlug: 'frames',
    }),
  transformVariant: async ({ variantName }) => ({
    file: await readFramesVariantPng({ variantName }),
    height: 1600,
    status: 'complete',
    width: 1600,
  }),
}

/**
 * A main-file stage for SVGs, such as a watermark, that adds `svgStamp` to the end of the file.
 * It runs only when the document sets `stampSvg`.
 */
export const svgStampStage: UploadTransformer = {
  slug: 'svg-stamp-stage',
  mimeTypes: ['image/svg+xml'],
  canTransform: (args) => isHookVariantMedia(args) && args.doc.stampSvg === true,
  transformFile: async ({ file }) => ({
    file: new File([`${await file.text()}${svgStamp}`], file.name, { type: file.type }),
    status: 'continue',
  }),
}

/**
 * A main-file stage for PNGs only, such as a watermark, that records each file and its
 * `options`. `imageStageBehaviour: 'ineligible'` on the document makes its `canTransform`
 * return false.
 */
export const recordingImageStage: UploadTransformer = {
  slug: 'recording-image-stage',
  mimeTypes: ['image/png'],
  canTransform: (args) =>
    isHookVariantMedia(args) && args.doc.imageStageBehaviour !== 'ineligible'
      ? { canTransform: true, options: { watermark: args.mimeType } }
      : false,
  transformFile: ({ file, options, variantName }) => {
    recordedImageStageFileTypes.push(file.type)
    recordedImageStageOptions.push(options)
    recordedStageVariantNames.push(variantName)
    return Promise.resolve({ status: 'continue' })
  },
}

/** A main-file stage for videos only that records each file it gets. */
export const recordingVideoOnlyStage: UploadTransformer = {
  slug: 'recording-video-only-stage',
  mimeTypes: ['video/mp4'],
  canTransform: isHookVariantMedia,
  transformFile: ({ file, variantName }) => {
    recordedVideoOnlyStageFileTypes.push(file.type)
    recordedStageVariantNames.push(variantName)
    return Promise.resolve({ status: 'continue' })
  },
}

/**
 * Stands in for a stage that draws a watermark. It is listed before every Sharp instance, runs
 * only when a test sets `context.isWatermarkStageEnabled`, and records the size and type of each
 * file. When
 * a test also sets `context.isWatermarkStageComplete`, it returns `complete`, so no later stage
 * runs.
 */
export const watermarkStage: UploadTransformer = {
  slug: 'watermark-stage',
  mimeTypes: ['image/*'],
  canTransform: ({ collectionSlug, req }) =>
    [convertedVariantMediaSlug, variantMediaSlug].includes(collectionSlug) &&
    req.context?.isWatermarkStageEnabled === true,
  transformFile: async ({ file, options, req }) => {
    const { height, width } = await sharp(Buffer.from(await file.arrayBuffer())).metadata()
    recordedWatermarkRuns.push({ height, options, type: file.type, width })

    return req.context?.isWatermarkStageComplete === true
      ? { file, status: 'complete' }
      : { status: 'continue' }
  },
}

/** Makes `blurhash` for PNGs on `image-hook-media`, a collection that no Sharp instance lists. */
export const imageBlurhashTransformer: UploadTransformer = {
  slug: 'image-blurhash',
  mimeTypes: ['image/png'],
  init: (config) =>
    registerUploadVariants({
      collections: { [imageHookMediaSlug]: { variants: [{ name: 'blurhash' }] } },
      config,
      transformerSlug: 'image-blurhash',
    }),
  transformVariant: async () => ({
    file: await readFixturePng(),
    height: 1600,
    status: 'complete',
    width: 1600,
  }),
}
