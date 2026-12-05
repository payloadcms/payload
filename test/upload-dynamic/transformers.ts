import type { FileData, UploadTransformer } from 'payload'
import type { TransformerWithInternalBridge } from 'payload/internal'
import type { Sharp } from 'sharp'

import { registerUploadVariants } from 'payload'
import { uploadTransformerInternal } from 'payload/internal'
import sharp from 'sharp'

import {
  dynamicMediaSlug,
  publicCloudMediaSlug,
  restrictedDynamicMediaSlug,
  versionedCloudMediaSlug,
  versionedDynamicMediaSlug,
} from './shared.js'

const dynamicCollectionSlugs = [
  dynamicMediaSlug,
  publicCloudMediaSlug,
  restrictedDynamicMediaSlug,
  versionedCloudMediaSlug,
  versionedDynamicMediaSlug,
]

type Crop = { height: number; width: number; x: number; y: number }

/** Each `handleRequest` call of `requestCropTransformer`, so a test can check what it was given. */
export const requestCropCalls: { crop: Crop | null; purpose: string; variantName?: string }[] = []

/** Inputs handed to a signing-only provider; no image bytes are needed to build its redirect. */
export const signedImagePlans: {
  crop: Crop | null
  document: Readonly<Record<string, unknown>>
  focalPoint: { x: number; y: number } | null
  original: FileData['original']
  overrides: { quality?: number; width?: number }
  preset: { width: number } | null
  variantName?: string
}[] = []

const toImageResponse = async ({ image, mimeType }: { image: Sharp; mimeType: string }) =>
  new Response(new Uint8Array(await image.toBuffer()), { headers: { 'Content-Type': mimeType } })

/**
 * Applies the saved crop to the original when the file is requested, as a CDN transformer would,
 * so the collection stores only the original. A `w` query parameter adds a request-override stage
 * that resizes the cropped file.
 */
export const requestCropTransformer: UploadTransformer = {
  slug: 'request-crop',
  canTransform: ({ collectionSlug, operation, purpose, req }) => {
    if (!dynamicCollectionSlugs.includes(collectionSlug) || operation !== 'request') {
      return false
    }

    if (purpose === 'persisted-default') {
      return { canTransform: true, handledTransformKeys: ['crop'], options: { purpose } }
    }

    return req.searchParams?.has('w') ||
      (req.headers.get('x-test-sign-image') === 'true' && req.searchParams?.has('q'))
      ? { canTransform: true, options: { purpose } }
      : false
  },
  handleRequest: async ({
    doc,
    getOriginalFile,
    getSourceFile,
    mimeType,
    options,
    req,
    variantName,
  }) => {
    const { purpose } = options as { purpose: string }
    const crop = (doc._transforms as { crop?: Crop } | null)?.crop ?? null

    requestCropCalls.push({ crop, purpose, variantName })

    if (req.headers.get('x-test-sign-image') === 'true') {
      const overrides = {
        ...(req.searchParams.has('q') && { quality: Number(req.searchParams.get('q')) }),
        ...(req.searchParams.has('w') && { width: Number(req.searchParams.get('w')) }),
      }

      signedImagePlans.push({
        document: doc,
        crop,
        focalPoint:
          (doc._transforms as { focalPoint?: { x: number; y: number } } | null)?.focalPoint ?? null,
        original: doc.original as FileData['original'],
        overrides,
        preset: variantName === 'card' ? { width: 400 } : null,
        variantName,
      })

      const location = new URL(`https://images.example.test/signed/${variantName ?? 'default'}`)

      if (overrides.width !== undefined) {
        location.searchParams.set('w', String(overrides.width))
      }

      if (overrides.quality !== undefined) {
        location.searchParams.set('q', String(overrides.quality))
      }

      location.searchParams.set('signature', 'fixture-signature')

      return { response: Response.redirect(location, 302), status: 'complete' }
    }

    if (purpose === 'persisted-default') {
      const original = sharp(Buffer.from(await (await getOriginalFile()).arrayBuffer()))
      const cropped = crop
        ? original.extract({ height: crop.height, left: crop.x, top: crop.y, width: crop.width })
        : original

      return {
        response: await toImageResponse({
          image: variantName === 'card' ? cropped.resize({ width: 400 }) : cropped,
          mimeType,
        }),
        status: 'continue',
      }
    }

    const source = sharp(Buffer.from(await (await getSourceFile()).arrayBuffer()))

    return {
      response: await toImageResponse({
        image: source.resize({ width: Number(req.searchParams.get('w')) }),
        mimeType,
      }),
      status: 'continue',
    }
  },
  // Declares a `card` size, 400px wide, that is built on request, as a CDN transformer's size
  // presets would be.
  init: (config) =>
    registerUploadVariants({
      collections: {
        [dynamicMediaSlug]: { variants: [{ name: 'card' }] },
        [restrictedDynamicMediaSlug]: { variants: [{ name: 'card' }] },
        [versionedDynamicMediaSlug]: { variants: [{ name: 'card' }] },
        [versionedCloudMediaSlug]: { variants: [{ name: 'card' }] },
      },
      config,
      transformerSlug: 'request-crop',
    }),
  mimeTypes: ['image/*'],
}

/** Applies the saved crop at upload time when a test sets `context.isUploadCropEnabled`. */
export const uploadCropTransformer: UploadTransformer = {
  slug: 'upload-crop',
  canTransform: ({ collectionSlug, operation, req }) =>
    [dynamicMediaSlug, versionedCloudMediaSlug, versionedDynamicMediaSlug].includes(
      collectionSlug,
    ) &&
    operation === 'upload' &&
    req.context?.isUploadCropEnabled === true
      ? { canTransform: true, handledTransformKeys: ['crop'] }
      : false,
  mimeTypes: ['image/*'],
  transformFile: async ({ doc, file }) => {
    const crop = (doc._transforms as { crop?: Crop } | null)?.crop

    if (!crop) {
      return { status: 'continue' }
    }

    const cropped = await sharp(Buffer.from(await file.arrayBuffer()))
      .extract({ height: crop.height, left: crop.x, top: crop.y, width: crop.width })
      .toBuffer()

    return {
      file: new File([new Uint8Array(cropped)], file.name, { type: file.type }),
      status: 'continue',
    }
  },
}

/**
 * A bridge like Sharp's that claims no keys, when a test sets `context.isUploadBridgeEnabled`. It is
 * planned for the upload, but does not run when the saved keys are applied at request time.
 */
export const uploadBridgeTransformer: TransformerWithInternalBridge & UploadTransformer = {
  slug: 'upload-bridge',
  canTransform: ({ collectionSlug, operation, req }) =>
    collectionSlug === dynamicMediaSlug &&
    operation === 'upload' &&
    req.context?.isUploadBridgeEnabled === true,
  mimeTypes: ['image/*'],
  transformFile: () => Promise.resolve({ status: 'continue' }),
  [uploadTransformerInternal]: {
    transformUpload: ({ file }) => Promise.resolve([{ fieldPath: 'filename', file }]),
  },
}

/**
 * Owns an `archive` size on the versioned collection for videos, and declines every request. A test
 * points its ownership at images to check that a restore leaves out a size whose owner cannot build
 * it, while `request-crop` still builds `card`.
 */
export const declinedArchiveTransformer: UploadTransformer = {
  slug: 'declined-archive',
  canTransform: () => false,
  handleRequest: () => Promise.resolve({ status: 'continue' }),
  init: (config) =>
    registerUploadVariants({
      collections: { [versionedDynamicMediaSlug]: { variants: [{ name: 'archive' }] } },
      config,
      transformerSlug: 'declined-archive',
    }),
  mimeTypes: ['video/*'],
}
