import { sharpTransformer } from '@payloadcms/transformer-sharp'
import path from 'path'
import sharp from 'sharp'
import { fileURLToPath } from 'url'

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
  convertedVariantMediaSlug,
  hookVariantMediaSlug,
  outsideFitMediaSlug,
  resizePreviewMediaSlug,
  severalOwnersMediaSlug,
  variantMediaSlug,
} from './shared.js'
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

export default buildConfigWithDefaults({
  suite: 'upload-transformers',
  config: {
    admin: {
      importMap: {
        baseDir: path.resolve(dirname),
      },
    },
    collections: [
      TransformerMedia,
      ResizePreviewMedia,
      OutsideFitMedia,
      VariantMedia,
      ConvertedVariantMedia,
      RequestVariantsMedia,
      UnstoredRequestVariantsMedia,
      SeveralOwnersMedia,
      ContractMedia,
      HookVariantMedia,
      ImageHookMedia,
      VersionedHookVariantMedia,
      NoLocalStorageHookVariantMedia,
    ],
    typescript: {
      outputFile: path.resolve(dirname, 'payload-types.ts'),
    },
    upload: {
      transformers: [
        watermarkStage,
        // The fallback Sharp instance, copied by two plugins that each wrap every transformer.
        copyTransformer({
          method: 'descriptors',
          transformer: copyTransformer({
            method: 'spread',
            transformer: sharpTransformer({
              dynamic: { collections: [resizePreviewMediaSlug] },
              sharp: countingDynamicOnlySharp,
            }),
          }),
        }),
        sharpTransformer({
          slug: 'sharp-outside',
          dynamic: { collections: [outsideFitMediaSlug], fit: 'outside' },
        }),
        sharpTransformer({
          slug: 'sharp-variants',
          collections: {
            [variantMediaSlug]: { variants: [{ name: 'thumbnail', height: 100, width: 100 }] },
            [convertedVariantMediaSlug]: {
              variants: [
                // Sharp's format object, not the string, so the size's type comes from its `id`.
                {
                  name: 'webp',
                  formatOptions: { format: sharp.format.webp },
                  height: 50,
                  width: 50,
                },
              ],
            },
            [severalOwnersMediaSlug]: {
              variants: [
                { name: 'thumbnail', height: 100, width: 100 },
                // Named as `pngBadgeTransformer` would name its `badge` variant.
                {
                  name: 'square',
                  generateImageName: ({ extension, originalName }) =>
                    `${originalName}-badge.${extension}`,
                  height: 50,
                  width: 50,
                },
              ],
            },
          },
        }),
        sharpTransformer({
          slug: 'sharp-hook-media',
          collections: {
            [hookVariantMediaSlug]: {
              variants: [
                { name: 'thumbnail', height: 100, width: 100 },
                { name: 'card', height: 300, width: 300 },
              ],
            },
          },
        }),
        posterTransformer,
        squarePosterTransformer,
        blurTransformer,
        imageBlurhashTransformer,
        framesTransformer,
        stageAndHookOwnerTransformer,
        svgThumbnailTransformer,
        svgStampStage,
        recordingImageStage,
        recordingVideoOnlyStage,
        requestVariantsTransformer,
        ...testTransformers,
        ...contractTransformers,
        pdfPreviewTransformer,
        pdfCoverTransformer,
        pngBadgeTransformer,
      ],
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
