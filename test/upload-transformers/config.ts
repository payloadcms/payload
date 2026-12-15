import { sharpTransformer } from '@payloadcms/transformer-sharp'
import path from 'path'
import sharp from 'sharp'
import { fileURLToPath } from 'url'

import { withUploadConfig } from '../__helpers/shared/withUploadConfig.js'
import { buildConfigWithDefaults } from '../buildConfigWithDefaults.js'
import { devUser } from '../credentials.js'
import { ContractMedia } from './collections/ContractMedia/index.js'
import { ConvertedVariantMedia } from './collections/ConvertedVariantMedia/index.js'
import { HookVariantMedia } from './collections/HookVariantMedia/index.js'
import { ImageHookMedia } from './collections/ImageHookMedia/index.js'
import { NoLocalStorageHookVariantMedia } from './collections/NoLocalStorageHookVariantMedia/index.js'
import { OutsideFitMedia } from './collections/OutsideFitMedia/index.js'
import { RequestVariantsMedia } from './collections/RequestVariantsMedia/index.js'
import { ResizePreviewMedia } from './collections/ResizePreviewMedia/index.js'
import { SeveralOwnersMedia } from './collections/SeveralOwnersMedia/index.js'
import { TransformerMedia } from './collections/TransformerMedia/index.js'
import { UnstoredRequestVariantsMedia } from './collections/UnstoredRequestVariantsMedia/index.js'
import { VariantMedia } from './collections/VariantMedia/index.js'
import { VersionedHookVariantMedia } from './collections/VersionedHookVariantMedia/index.js'
import { contractTransformers } from './contractFixtures.js'
import {
  blurTransformer,
  framesTransformer,
  imageBlurhashTransformer,
  posterTransformer,
  recordingImageStage,
  recordingVideoOnlyStage,
  squarePosterTransformer,
  stageAndHookOwnerTransformer,
  svgStampStage,
  svgThumbnailTransformer,
  watermarkStage,
} from './hookVariantFixtures.js'
import {
  copyTransformer,
  countingDynamicOnlySharp,
  pdfCoverTransformer,
  pdfPreviewTransformer,
  pngBadgeTransformer,
  requestVariantsTransformer,
  testTransformers,
} from './transformerFixtures.js'

const filename = fileURLToPath(import.meta.url)
const dirname = path.dirname(filename)

const copiedSharp = copyTransformer({
  method: 'descriptors',
  transformer: copyTransformer({
    method: 'spread',
    transformer: sharpTransformer({ sharp: countingDynamicOnlySharp }),
  }),
})

export default buildConfigWithDefaults({
  suite: 'upload-transformers',
  config: {
    admin: {
      importMap: {
        baseDir: path.resolve(dirname),
      },
    },
    collections: [
      {
        slug: 'plain-attachments',
        fields: [],
        upload: { staticDir: path.resolve(dirname, 'media') },
      },
      {
        slug: 'sharp-image-sizes',
        fields: [],
        upload: {
          imageSizes: [
            { name: 'preview', fit: 'contain', height: 24, width: 24 },
            { name: 'padded', height: 24, width: 24 },
            { name: 'stretched', height: 24, width: 24 },
            { name: 'leftCrop', fit: 'cover', height: 24, width: 24 },
            { name: 'focalCrop', fit: 'cover', height: 24, width: 24 },
          ],
          staticDir: path.resolve(dirname, 'media'),
          transformers: [
            sharpTransformer({
              variants: {
                leftCrop: { position: 'left' },
                padded: { background: '#ffffff', fit: 'contain', position: 'bottom' },
                stretched: { fit: 'fill' },
              },
            }),
          ],
        },
        versions: false,
      },
      {
        slug: 'sharp-small-images',
        fields: [],
        upload: {
          imageSizes: [
            { name: 'skipped', height: 96, width: 96 },
            { name: 'retained', height: 96, width: 96 },
            { name: 'retainedCover', fit: 'cover', width: 48 },
            { name: 'enlarged', height: 48, width: 96 },
          ],
          staticDir: path.resolve(dirname, 'media'),
          transformers: [
            sharpTransformer({
              variants: {
                enlarged: { onSmallerImage: 'enlarge' },
                retained: { fit: 'contain', format: 'webp', onSmallerImage: 'retain', quality: 20 },
                retainedCover: { onSmallerImage: 'retain' },
              },
            }),
          ],
        },
        versions: false,
      },
      {
        slug: 'sharp-image-quality',
        fields: [],
        upload: {
          imageSizes: [
            { name: 'qualityOnly' },
            { name: 'providerFormat' },
            { name: 'legacyJpegFormat' },
            { name: 'avifFormat' },
            { name: 'defaultSize', width: 48 },
            { name: 'skipSmaller', width: 48 },
            { name: 'qualitySize', width: 48 },
          ],
          staticDir: path.resolve(dirname, 'media'),
          transformers: [
            sharpTransformer({
              variants: {
                avifFormat: { format: 'avif', quality: 55 },
                providerFormat: { formatOptions: { format: sharp.format.webp }, quality: 37 },
                // Sharp accepts the jpg alias at runtime, but its type only lists jpeg.
                legacyJpegFormat: {
                  formatOptions: { format: 'jpg' as keyof typeof sharp.format },
                  quality: 28,
                },
                qualityOnly: { quality: 20 },
                qualitySize: { quality: 20 },
                skipSmaller: { onSmallerImage: 'skip' },
              },
            }),
          ],
        },
        versions: false,
      },
      withUploadConfig({
        collection: TransformerMedia,
        upload: { transformers: [copiedSharp, ...testTransformers] },
      }),
      withUploadConfig({
        collection: ResizePreviewMedia,
        upload: {
          transformers: [sharpTransformer({ dynamic: true, sharp: countingDynamicOnlySharp })],
        },
      }),
      withUploadConfig({
        collection: OutsideFitMedia,
        upload: {
          imageSizes: [
            { name: 'cover', fit: 'cover', height: 40, width: 40 },
            { name: 'outside', height: 40, width: 40 },
          ],
          transformers: [
            sharpTransformer({
              dynamic: { fit: 'outside' },
              variants: { outside: { fit: 'outside' } },
            }),
          ],
        },
      }),
      withUploadConfig({
        collection: VariantMedia,
        upload: {
          imageSizes: [{ name: 'thumbnail', height: 100, width: 100 }],
          transformers: [watermarkStage, sharpTransformer(), ...contractTransformers],
        },
      }),
      withUploadConfig({
        collection: ConvertedVariantMedia,
        upload: {
          imageSizes: [{ name: 'webp', height: 50, width: 50 }],
          transformers: [
            watermarkStage,
            // Sharp's format object supplies its own format ID.
            sharpTransformer({
              variants: { webp: { formatOptions: { format: sharp.format.webp } } },
            }),
          ],
        },
      }),
      withUploadConfig({
        collection: RequestVariantsMedia,
        upload: {
          transformers: [copiedSharp, requestVariantsTransformer],
        },
      }),
      withUploadConfig({
        collection: UnstoredRequestVariantsMedia,
        upload: {
          imageSizes: [{ name: 'card' }],
          transformers: [requestVariantsTransformer],
        },
      }),
      withUploadConfig({
        collection: SeveralOwnersMedia,
        upload: {
          imageSizes: [
            { name: 'thumbnail', height: 100, width: 100 },
            {
              name: 'square',
              generateImageName: ({ extension, originalName }) =>
                `${originalName}-badge.${extension}`,
              height: 50,
              width: 50,
            },
          ],
          transformers: [
            sharpTransformer(),
            pdfPreviewTransformer,
            pdfCoverTransformer,
            pngBadgeTransformer,
          ],
        },
      }),
      withUploadConfig({
        collection: ContractMedia,
        upload: { transformers: contractTransformers },
      }),
      withUploadConfig({
        collection: HookVariantMedia,
        upload: {
          imageSizes: [
            { name: 'thumbnail', height: 100, width: 100 },
            { name: 'card', height: 300, width: 300 },
          ],
          transformers: [
            sharpTransformer(),
            posterTransformer,
            blurTransformer,
            stageAndHookOwnerTransformer,
            svgThumbnailTransformer,
            svgStampStage,
            recordingImageStage,
            recordingVideoOnlyStage,
          ],
        },
      }),
      withUploadConfig({
        collection: ImageHookMedia,
        upload: { transformers: [sharpTransformer(), imageBlurhashTransformer] },
      }),
      withUploadConfig({
        collection: VersionedHookVariantMedia,
        upload: { transformers: [sharpTransformer(), posterTransformer, squarePosterTransformer] },
      }),
      withUploadConfig({
        collection: NoLocalStorageHookVariantMedia,
        upload: { transformers: [framesTransformer] },
      }),
    ],
    typescript: {
      outputFile: path.resolve(dirname, 'payload-types.ts'),
    },
  },
  seed: async (payload) => {
    await payload.create({
      collection: 'users',
      data: {
        email: devUser.email,
        password: devUser.password,
      },
      overrideAccess: true,
    })
  },
})
