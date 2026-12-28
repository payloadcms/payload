import type { SharpTransformerOptions } from '@payloadcms/transformer-sharp'
import type { ImageSize } from 'payload'

import { sharpTransformer } from '@payloadcms/transformer-sharp'
import path from 'path'
import { fileURLToPath } from 'url'

import { getTestSuiteDir } from '../__helpers/shared/getTestSuiteDir.js'
import { withUploadConfig } from '../__helpers/shared/withUploadConfig.js'
import { buildConfigWithDefaults } from '../buildConfigWithDefaults.js'
import { AdminThumbnailFunction } from './collections/AdminThumbnailFunction/index.js'
import { AdminThumbnailSize } from './collections/AdminThumbnailSize/index.js'
import { AdminThumbnailWithSearchQueries } from './collections/AdminThumbnailWithSearchQueries/index.js'
import { AdminUploadControl } from './collections/AdminUploadControl/index.js'
import {
  AdminUploadFilePreviewMap,
  AdminUploadFilePreviewSingle,
} from './collections/AdminUploadFilePreview/index.js'
import { AnyImageTypeCollection } from './collections/AnyImageType/index.js'
import { BulkUploadsCollection } from './collections/BulkUploads/index.js'
import { BulkUploadsHookErrorCollection } from './collections/BulkUploadsHookError/index.js'
import { ClientUploadTempFileCollection } from './collections/ClientUploadTempFile/index.js'
import { CustomUploadFieldCollection } from './collections/CustomUploadField/index.js'
import { FileMimeType } from './collections/FileMimeType/index.js'
import { FilePreviewCollection } from './collections/FilePreview/index.js'
import { NoFilesRequired } from './collections/NoFilesRequired/index.js'
import { RelationToNoFilesRequired } from './collections/RelationToNoFilesRequired/index.js'
import { SimpleRelationshipCollection } from './collections/SimpleRelationship/index.js'
import { Uploads1 } from './collections/Upload1/index.js'
import { Uploads2 } from './collections/Upload2/index.js'
import { seed } from './seed.js'
import {
  allowListMediaSlug,
  animatedTypeMedia,
  audioSlug,
  constructorOptionsSlug,
  customFileNameMediaSlug,
  enlargeSlug,
  fileAccessMediaSlug,
  focalNoSizesSlug,
  hideFileInputOnCreateSlug,
  imageSizesOnlySlug,
  listViewPreviewSlug,
  mediaSlug,
  mediaWithFieldsSlug,
  mediaWithImageSizeAdminPropsSlug,
  mediaWithoutCacheTagsSlug,
  mediaWithoutDeleteAccessSlug,
  mediaWithoutRelationPreviewSlug,
  mediaWithoutWriteAccessSlug,
  mediaWithRelationPreviewSlug,
  noRestrictFileMimeTypesSlug,
  noRestrictFileTypesSlug,
  pdfOnlySlug,
  prefixMediaSlug,
  reduceSlug,
  relationPreviewSlug,
  relationSlug,
  restrictedMimeTypesSlug,
  restrictFileTypesSlug,
  skipAllowListSafeFetchMediaSlug,
  skipSafeFetchHeaderFilterSlug,
  skipSafeFetchMediaSlug,
  svgOnlySlug,
  threeDimensionalSlug,
  unstoredMediaSlug,
  versionSlug,
  withoutEnlargeSlug,
} from './shared.js'

const filename = fileURLToPath(import.meta.url)
const dirname = getTestSuiteDir({ fallbackDir: path.dirname(filename), suitePath: 'uploads' })

const focalTestVariants: ImageSize[] = [
  { name: 'focalTest', height: 300, width: 400 },
  { name: 'focalTest2', height: 300, width: 600 },
  { name: 'focalTest3', height: 300, width: 900 },
]

const gifImageSizes: ImageSize[] = [
  { name: 'small', height: 100, width: 100 },
  { name: 'large', height: 1000, width: 1000 },
]
const gifVariantOptions: NonNullable<SharpTransformerOptions['variants']> = {
  small: { formatOptions: { format: 'gif', options: { quality: 90 } } },
  large: { formatOptions: { format: 'gif', options: { quality: 90 } } },
}
export default buildConfigWithDefaults({
  suite: 'uploads',
  config: {
    admin: {
      dashboard: {
        defaultLayout: [
          { widgetSlug: 'welcome', width: 'full' },
          { widgetSlug: 'upload-dropzone', width: 'full' },
          { widgetSlug: 'activity', width: 'full' },
          { widgetSlug: 'collections', width: 'full' },
        ],
        widgets: [],
      },
      importMap: {
        baseDir: path.resolve(dirname),
      },
    },
    localization: {
      locales: ['en', 'es', 'fr'],
      defaultLocale: 'en',
    },
    collections: [
      {
        slug: relationSlug,
        versions: { drafts: { autosave: true } },
        fields: [
          {
            name: 'image',
            type: 'upload',
            relationTo: 'media',
          },
          {
            name: 'versionedImage',
            type: 'upload',
            relationTo: versionSlug,
          },
          {
            name: 'hideFileInputOnCreate',
            type: 'upload',
            relationTo: hideFileInputOnCreateSlug,
          },
          {
            name: 'hasManyImage',
            type: 'upload',
            relationTo: 'media',
            hasMany: true,
          },
          {
            name: 'polymorphicUploads',
            type: 'upload',
            relationTo: ['uploads-1', 'uploads-2'],
            hasMany: true,
          },
          {
            type: 'tabs',
            tabs: [
              {
                label: 'a',
                fields: [
                  {
                    name: 'blocks',
                    type: 'blocks',
                    blocks: [
                      {
                        slug: 'localizedMediaBlock',
                        fields: [
                          {
                            name: 'media',
                            type: 'upload',
                            relationTo: 'media',
                            localized: true,
                            required: true,
                          },
                          {
                            name: 'relatedMedia',
                            type: 'relationship',
                            relationTo: 'media',
                            localized: true,
                            hasMany: true,
                            maxRows: 5,
                          },
                        ],
                      },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
      {
        slug: audioSlug,
        fields: [
          {
            name: 'audio',
            type: 'upload',
            filterOptions: {
              mimeType: {
                in: ['audio/mpeg'],
              },
            },
            relationTo: 'media',
          },
        ],
        versions: false,
      },
      {
        slug: 'gif-resize',
        fields: [],
        upload: {
          mimeTypes: ['image/gif'],
          staticDir: path.resolve(dirname, './media-gif'),
          imageSizes: gifImageSizes,
          transformers: [
            sharpTransformer({
              formatOptions: {
                format: 'gif',
              },
              resizeOptions: {
                height: 200,
                position: 'center',
                width: 200,
              },
              variants: gifVariantOptions,
            }),
          ],
        },
        versions: false,
      },
      {
        slug: 'filename-compound-index',
        fields: [
          {
            name: 'alt',
            type: 'text',
            admin: {
              description: 'Alt text to be used for compound index',
            },
          },
        ],
        upload: {
          filenameCompoundIndex: ['filename', 'alt'],
          mimeTypes: ['image/*'],
          staticDir: path.resolve(dirname, './media'),
          imageSizes: gifImageSizes,
          transformers: [sharpTransformer({ variants: gifVariantOptions })],
        },
        versions: false,
      },
      {
        slug: 'no-image-sizes',
        fields: [],
        upload: {
          mimeTypes: ['image/png', 'image/jpg', 'image/jpeg'],
          staticDir: path.resolve(dirname, './no-image-sizes'),
          transformers: [
            sharpTransformer({
              resizeOptions: {
                height: 200,
                position: 'center',
                width: 200,
              },
            }),
          ],
        },
        versions: false,
      },
      {
        slug: 'object-fit',
        fields: [],
        upload: {
          mimeTypes: ['image/png', 'image/jpg', 'image/jpeg'],
          staticDir: path.resolve(dirname, './object-fit'),
          imageSizes: [
            { name: 'fitContain', height: 300, width: 400 },
            { name: 'fitInside', height: 400, width: 300 },
            { name: 'fitCover', height: 300, width: 900 },
            { name: 'fitOutside', height: 200, width: 900 },
          ],
          transformers: [
            sharpTransformer({
              variants: {
                fitContain: { fit: 'contain' },
                fitInside: { fit: 'inside' },
                fitCover: { fit: 'cover' },
                fitOutside: { fit: 'outside' },
              },
            }),
          ],
        },
        versions: false,
      },
      {
        slug: 'with-meta-data',
        fields: [],
        upload: {
          mimeTypes: ['image/png', 'image/jpg', 'image/jpeg'],
          staticDir: path.resolve(dirname, './with-meta-data'),
          imageSizes: [{ name: 'sizeOne', height: 300, width: 400 }],
          transformers: [sharpTransformer({ withMetadata: true })],
        },
        versions: false,
      },
      {
        slug: 'without-meta-data',
        fields: [],
        upload: {
          mimeTypes: ['image/png', 'image/jpg', 'image/jpeg'],
          staticDir: path.resolve(dirname, './without-meta-data'),
          imageSizes: [{ name: 'sizeTwo', height: 400, width: 300 }],
          transformers: [sharpTransformer({ withMetadata: false })],
        },
        versions: false,
      },
      {
        slug: 'with-only-jpeg-meta-data',
        fields: [],
        upload: {
          staticDir: path.resolve(dirname, './with-only-jpeg-meta-data'),
          imageSizes: [{ name: 'sizeThree', height: 400, width: 300 }],
          transformers: [
            sharpTransformer({
              variants: { sizeThree: { withoutEnlargement: false } },
              withMetadata: ({ metadata }) => Promise.resolve(metadata.format === 'jpeg'),
            }),
          ],
        },
        versions: false,
      },
      {
        slug: 'crop-only',
        fields: [],
        upload: {
          mimeTypes: ['image/png', 'image/jpg', 'image/jpeg'],
          staticDir: path.resolve(dirname, './crop-only'),
          focalPoint: false,
          imageSizes: focalTestVariants,
          transformers: [sharpTransformer()],
        },
        versions: false,
      },
      {
        slug: 'focal-only',
        fields: [],
        upload: {
          mimeTypes: ['image/png', 'image/jpg', 'image/jpeg'],
          staticDir: path.resolve(dirname, './focal-only'),
          crop: false,
          imageSizes: focalTestVariants,
          transformers: [sharpTransformer()],
        },
        versions: false,
      },
      {
        slug: imageSizesOnlySlug,
        fields: [],
        upload: {
          staticDir: path.resolve(dirname, './image-sizes-only'),
          crop: false,
          focalPoint: false,
          imageSizes: [
            { name: 'sizeOne', height: 300, width: 400 },
            { name: 'sizeTwo', height: 400, width: 300 },
          ],
          transformers: [sharpTransformer()],
        },
        versions: false,
      },
      {
        slug: focalNoSizesSlug,
        fields: [],
        upload: {
          mimeTypes: ['image/png', 'image/jpg', 'image/jpeg'],
          staticDir: path.resolve(dirname, './focal-no-sizes'),
          crop: false,
          focalPoint: true,
          transformers: [sharpTransformer()],
        },
        versions: false,
      },
      {
        slug: mediaSlug,
        fields: [
          {
            type: 'text',
            name: 'alt',
          },
          {
            type: 'text',
            name: 'localized',
            localized: true,
          },
        ],
        upload: {
          staticDir: path.resolve(dirname, './media'),
          pasteURL: false,
          imageSizes: [
            { name: 'maintainedAspectRatio', height: undefined, width: 1024 },
            { name: 'differentFormatFromMainImage', height: undefined, width: 200 },
            { name: 'maintainedImageSize', height: undefined, width: undefined },
            { name: 'maintainedImageSizeWithNewFormat', height: undefined, width: undefined },
            { name: 'accidentalSameSize', height: 80, width: 320 },
            { name: 'tablet', height: 480, width: 640 },
            { name: 'mobile', height: 240, width: 320 },
            { name: 'icon', height: 16, width: 16 },
            ...focalTestVariants,
            { name: 'focalTest4', height: 400, width: 300 },
            { name: 'focalTest5', height: 600, width: 300 },
            { name: 'focalTest6', height: 800, width: 300 },
            { name: 'focalTest7', height: 300, width: 300 },
            { name: 'undefinedHeight', width: 300 },
          ],
          transformers: [
            sharpTransformer({
              formatOptions: {
                format: 'png',
                options: { quality: 90 },
              },
              variants: {
                maintainedAspectRatio: {
                  crop: 'center',
                  formatOptions: { format: 'png', options: { quality: 90 } },
                  position: 'center',
                },
                differentFormatFromMainImage: {
                  formatOptions: { format: 'jpg', options: { quality: 90 } },
                },
                maintainedImageSizeWithNewFormat: {
                  formatOptions: { format: 'jpg', options: { quality: 90 } },
                },
                accidentalSameSize: { position: 'top' },
                mobile: { crop: 'left top' },
              },
              dynamic: true,
            }),
          ],
        },
        versions: false,
      },
      {
        slug: allowListMediaSlug,
        fields: [],
        upload: {
          pasteURL: {
            allowList: [
              { protocol: 'http', hostname: '127.0.0.1', port: '', search: '' },
              { protocol: 'http', hostname: 'localhost', port: '', search: '' },
              { protocol: 'http', hostname: '[::1]', port: '', search: '' },
              { protocol: 'http', hostname: '10.0.0.1', port: '', search: '' },
              { protocol: 'http', hostname: '192.168.1.1', port: '', search: '' },
              { protocol: 'http', hostname: '172.16.0.1', port: '', search: '' },
              { protocol: 'http', hostname: '169.254.1.1', port: '', search: '' },
              { protocol: 'http', hostname: '224.0.0.1', port: '', search: '' },
              { protocol: 'http', hostname: '0.0.0.0', port: '', search: '' },
              { protocol: 'http', hostname: '255.255.255.255', port: '', search: '' },
            ],
          },
          staticDir: path.resolve(dirname, './media'),
        },
        versions: false,
      },
      {
        slug: skipSafeFetchMediaSlug,
        fields: [],
        upload: {
          skipSafeFetch: true,
          staticDir: path.resolve(dirname, './media'),
        },
        versions: false,
      },
      {
        slug: skipSafeFetchHeaderFilterSlug,
        fields: [],
        upload: {
          skipSafeFetch: true,
          staticDir: path.resolve(dirname, './media'),
          externalFileHeaderFilter: (headers) => headers, // Keep all headers including cookies
        },
        versions: false,
      },
      {
        slug: skipAllowListSafeFetchMediaSlug,
        fields: [],
        upload: {
          skipSafeFetch: [{ protocol: 'http', hostname: '127.0.0.1', port: '', search: '' }],
          staticDir: path.resolve(dirname, './media'),
        },
        versions: false,
      },
      {
        slug: restrictFileTypesSlug,
        fields: [],
        upload: {
          allowRestrictedFileTypes: false,
          staticDir: path.resolve(dirname, './media'),
        },
        versions: false,
      },
      {
        slug: noRestrictFileTypesSlug,
        fields: [],
        upload: {
          allowRestrictedFileTypes: true,
          staticDir: path.resolve(dirname, './media'),
        },
        versions: false,
      },
      {
        slug: noRestrictFileMimeTypesSlug,
        fields: [],
        upload: {
          mimeTypes: ['text/html'],
          staticDir: path.resolve(dirname, './media'),
        },
        versions: false,
      },
      {
        slug: pdfOnlySlug,
        fields: [],
        upload: {
          staticDir: path.resolve(dirname, './media'),
          mimeTypes: ['application/pdf'],
        },
        versions: false,
      },
      {
        slug: restrictedMimeTypesSlug,
        fields: [],
        upload: {
          staticDir: path.resolve(dirname, './media'),
          mimeTypes: ['image/png'],
        },
        versions: false,
      },
      {
        slug: animatedTypeMedia,
        fields: [],
        upload: {
          staticDir: path.resolve(dirname, './media'),
          imageSizes: [
            { name: 'squareSmall', width: 480, height: 480 },
            { name: 'undefinedHeight', width: 300, height: undefined },
            { name: 'undefinedWidth', width: undefined, height: 300 },
            { name: 'undefinedAll', width: undefined, height: undefined },
            { name: 'focalCrop', width: 300, height: 150 },
          ],
          transformers: [
            sharpTransformer({
              resizeOptions: {
                position: 'center',
                width: 200,
                height: 200,
              },
              variants: {
                squareSmall: { position: 'centre', withoutEnlargement: false },
                focalCrop: { withoutEnlargement: false },
              },
            }),
          ],
        },
        versions: false,
      },
      {
        slug: enlargeSlug,
        fields: [],
        upload: {
          mimeTypes: [
            'image/png',
            'image/jpg',
            'image/jpeg',
            'image/gif',
            'image/svg+xml',
            'audio/mpeg',
          ],
          staticDir: path.resolve(dirname, './media/enlarge'),
          imageSizes: [
            { name: 'accidentalSameSize', height: 80, width: 320 },
            { name: 'sameSizeWithNewFormat', height: 80, width: 320 },
            { name: 'resizedLarger', height: 480, width: 640 },
            { name: 'resizedSmaller', height: 50, width: 180 },
            { name: 'widthLowerHeightLarger', height: 300, width: 300 },
            { name: 'undefinedHeightWithoutEnlargement', width: 4000, height: undefined },
          ],
          transformers: [
            sharpTransformer({
              variants: {
                accidentalSameSize: { withoutEnlargement: false },
                sameSizeWithNewFormat: {
                  formatOptions: { format: 'jpg', options: { quality: 90 } },
                  withoutEnlargement: false,
                },
                resizedLarger: { withoutEnlargement: false },
                widthLowerHeightLarger: { fit: 'contain' },
                undefinedHeightWithoutEnlargement: { withoutEnlargement: undefined },
              },
            }),
          ],
        },
        versions: false,
      },
      {
        slug: withoutEnlargeSlug,
        fields: [],
        upload: {
          staticDir: path.resolve(dirname, './media/without-enlarge'),
          transformers: [
            sharpTransformer({
              resizeOptions: {
                width: 1000,
                height: undefined,
                fit: 'inside',
                withoutEnlargement: true,
              },
            }),
          ],
        },
        versions: false,
      },
      {
        slug: reduceSlug,
        fields: [],
        upload: {
          mimeTypes: [
            'image/png',
            'image/jpg',
            'image/jpeg',
            'image/gif',
            'image/svg+xml',
            'audio/mpeg',
          ],
          staticDir: path.resolve(dirname, './media/reduce'),
          imageSizes: [
            { name: 'accidentalSameSize', height: 80, width: 320 },
            { name: 'sameSizeWithNewFormat', height: 80, width: 320 },
            { name: 'resizedLarger', height: 480, width: 640 },
            { name: 'resizedSmaller', height: 50, width: 180 },
          ],
          transformers: [
            sharpTransformer({
              variants: {
                accidentalSameSize: { withoutEnlargement: false },
                sameSizeWithNewFormat: {
                  formatOptions: { format: 'jpg', options: { quality: 90 } },
                  withoutReduction: true,
                },
                resizedSmaller: { withoutReduction: true },
              },
            }),
          ],
        },
        versions: false,
      },
      {
        slug: 'media-trim',
        fields: [],
        upload: {
          mimeTypes: ['image/png', 'image/jpg', 'image/jpeg'],
          staticDir: path.resolve(dirname, './media-trim'),
          imageSizes: [
            { name: 'trimNumber', height: undefined, width: 1024 },
            { name: 'trimString', height: undefined, width: 1024 },
            { name: 'trimOptions', height: undefined, width: 1024 },
          ],
          transformers: [
            sharpTransformer({
              trimOptions: 0,
              variants: {
                trimNumber: { trimOptions: 0 },
                trimString: { trimOptions: 0 },
                trimOptions: {
                  trimOptions: {
                    background: '#000000',
                    threshold: 50,
                  },
                },
              },
            }),
          ],
        },
        versions: false,
      },
      {
        slug: customFileNameMediaSlug,
        fields: [],
        upload: {
          mimeTypes: ['image/png', 'image/jpg', 'image/jpeg'],
          staticDir: path.resolve(dirname, `./${customFileNameMediaSlug}`),
          imageSizes: [
            {
              name: 'custom',
              height: 500,
              width: 500,
              generateImageName: ({ extension, height, width, sizeName }) =>
                `${sizeName}-${width}x${height}.${extension}`,
            },
          ],
          transformers: [sharpTransformer()],
        },
        versions: false,
      },
      {
        slug: unstoredMediaSlug,
        fields: [],
        upload: {
          staticDir: path.resolve(dirname, './media'),
          disableLocalStorage: true,
        },
        versions: false,
      },
      {
        slug: 'externally-served-media',
        fields: [],
        upload: {
          // Either use another web server like `npx serve -l 4000` (http://localhost:4000) or use the static server from the previous collection to serve the media folder (http://localhost:3000/media)
          staticDir: path.resolve(dirname, './media'),
        },
        versions: false,
      },
      Uploads1,
      Uploads2,
      AnyImageTypeCollection,
      AdminThumbnailFunction,
      AdminThumbnailWithSearchQueries,
      withUploadConfig({
        collection: AdminThumbnailSize,
        upload: {
          imageSizes: [
            { name: 'small', height: 100, width: 100 },
            { name: 'medium', height: 200, width: 200 },
          ],
          transformers: [sharpTransformer()],
        },
      }),
      AdminUploadControl,
      AdminUploadFilePreviewSingle,
      AdminUploadFilePreviewMap,
      FilePreviewCollection,
      NoFilesRequired,
      RelationToNoFilesRequired,
      {
        slug: 'optional-file',
        fields: [],
        upload: {
          filesRequiredOnCreate: false,
          staticDir: path.resolve(dirname, './optional'),
        },
        versions: false,
      },
      {
        slug: 'required-file',
        fields: [],
        upload: {
          filesRequiredOnCreate: true,
          staticDir: path.resolve(dirname, './required'),
        },
        versions: false,
      },
      {
        slug: versionSlug,
        fields: [
          {
            name: 'title',
            type: 'text',
          },
        ],
        upload: {
          filesRequiredOnCreate: true,
          staticDir: path.resolve(dirname, `./${versionSlug}`),
        },
        versions: {
          drafts: true,
        },
      },
      CustomUploadFieldCollection,
      {
        slug: mediaWithRelationPreviewSlug,
        fields: [
          {
            name: 'title',
            type: 'text',
          },
        ],
        upload: {
          displayPreview: true,
          staticDir: path.resolve(dirname, './media-with-relation-preview'),
        },
        versions: false,
      },
      {
        slug: mediaWithoutCacheTagsSlug,
        fields: [
          {
            name: 'title',
            type: 'text',
          },
        ],
        upload: {
          cacheTags: false,
          staticDir: path.resolve(dirname, './media'),
        },
        versions: false,
      },
      {
        slug: mediaWithoutRelationPreviewSlug,
        fields: [
          {
            name: 'title',
            type: 'text',
          },
        ],
        upload: {
          displayPreview: false,
          staticDir: path.resolve(dirname, './media'),
        },
        versions: false,
      },
      {
        slug: relationPreviewSlug,
        fields: [
          {
            name: 'imageWithPreview1',
            type: 'upload',
            relationTo: mediaWithRelationPreviewSlug,
          },
          {
            name: 'imageWithPreview2',
            type: 'upload',
            relationTo: mediaWithRelationPreviewSlug,
            displayPreview: true,
          },
          {
            name: 'imageWithoutPreview1',
            type: 'upload',
            relationTo: mediaWithRelationPreviewSlug,
            displayPreview: false,
          },
          {
            name: 'imageWithoutPreview2',
            type: 'upload',
            relationTo: mediaWithoutRelationPreviewSlug,
          },
          {
            name: 'imageWithPreview3',
            type: 'upload',
            relationTo: mediaWithoutRelationPreviewSlug,
            displayPreview: true,
          },
          {
            name: 'imageWithoutPreview3',
            type: 'upload',
            relationTo: mediaWithoutRelationPreviewSlug,
            displayPreview: false,
          },
        ],
        versions: false,
      },
      {
        slug: hideFileInputOnCreateSlug,
        upload: {
          hideFileInputOnCreate: true,
          hideRemoveFile: true,
          staticDir: path.resolve(dirname, 'uploads'),
        },
        hooks: {
          beforeOperation: [
            ({ req, operation }) => {
              if (operation !== 'create') {
                return
              }
              const buffer = Buffer.from('This file was generated by a hook', 'utf-8')
              req.file = {
                name: `${new Date().toISOString()}.txt`,
                data: buffer,
                mimetype: 'text/plain',
                size: buffer.length,
              }
            },
          ],
        },
        fields: [
          {
            name: 'title',
            type: 'text',
          },
        ],
        versions: false,
      },
      {
        slug: 'best-fit',
        fields: [
          {
            name: 'withAdminThumbnail',
            type: 'upload',
            relationTo: 'admin-thumbnail-function',
          },
          {
            name: 'withinRange',
            type: 'upload',
            relationTo: enlargeSlug,
          },
          {
            name: 'nextSmallestOutOfRange',
            type: 'upload',
            relationTo: 'focal-only',
          },
          {
            name: 'original',
            type: 'upload',
            relationTo: 'focal-only',
          },
        ],
        versions: false,
      },
      {
        slug: listViewPreviewSlug,
        fields: [
          {
            name: 'title',
            type: 'text',
          },
          {
            name: 'imageUpload',
            type: 'upload',
            relationTo: mediaWithRelationPreviewSlug,
            displayPreview: true,
          },
          {
            name: 'imageRelationship',
            type: 'relationship',
            relationTo: mediaWithRelationPreviewSlug,
          },
        ],
        versions: false,
      },
      {
        slug: threeDimensionalSlug,
        fields: [],
        upload: {
          crop: false,
          focalPoint: false,
          staticDir: path.resolve(dirname, './media'),
        },
        versions: false,
      },
      {
        slug: constructorOptionsSlug,
        fields: [],
        upload: {
          staticDir: path.resolve(dirname, './media'),
          transformers: [
            sharpTransformer({
              constructorOptions: {
                limitInputPixels: 100, // set lower than the collection upload fileSize limit default to test
              },
            }),
          ],
        },
        versions: false,
      },
      BulkUploadsCollection,
      BulkUploadsHookErrorCollection,
      withUploadConfig({
        collection: ClientUploadTempFileCollection,
        upload: {
          imageSizes: [{ name: 'thumbnail', height: 50, width: 50 }],
          transformers: [sharpTransformer()],
        },
      }),
      SimpleRelationshipCollection,
      FileMimeType,
      {
        slug: svgOnlySlug,
        fields: [],
        upload: {
          mimeTypes: ['image/svg+xml'],
          staticDir: path.resolve(dirname, './svg-only'),
        },
        versions: false,
      },
      {
        slug: mediaWithoutDeleteAccessSlug,
        fields: [],
        upload: {
          staticDir: path.resolve(dirname, './media'),
        },
        access: { delete: () => false },
        versions: false,
      },
      {
        slug: mediaWithoutWriteAccessSlug,
        access: {
          create: () => false,
          update: () => false,
        },
        fields: [],
        upload: {
          staticDir: path.resolve(dirname, './media'),
        },
        versions: false,
      },
      {
        slug: mediaWithImageSizeAdminPropsSlug,
        fields: [],
        upload: {
          staticDir: path.resolve(dirname, './media'),
          imageSizes: [
            {
              name: 'one',
              height: 200,
              width: 200,
              admin: {
                disabled: { column: true, filter: true },
              },
            },
            {
              name: 'two',
              height: 300,
              width: 300,
              admin: {
                disabled: { column: true },
              },
            },
            {
              name: 'three',
              height: 400,
              width: 400,
              admin: {
                disabled: { filter: true },
              },
            },
            { name: 'four', height: 400, width: 300 },
          ],
          transformers: [sharpTransformer()],
        },
        versions: false,
      },
      {
        slug: prefixMediaSlug,
        fields: [
          {
            name: 'prefix',
            type: 'text',
          },
        ],
        upload: {
          staticDir: path.resolve(dirname, './prefix-media'),
        },
        versions: false,
      },
      {
        slug: fileAccessMediaSlug,
        access: {
          read: () => ({
            visibility: {
              equals: 'public',
            },
          }),
        },
        fields: [
          {
            name: 'prefix',
            type: 'text',
          },
          {
            name: 'requestMetadata',
            type: 'text',
          },
          {
            name: 'url',
            localized: true,
            type: 'text',
          },
          {
            name: 'visibility',
            type: 'select',
            options: ['public', 'restricted'],
            required: true,
          },
        ],
        hooks: {
          beforeChange: [
            ({ data, req }) => ({
              ...data,
              requestMetadata: `${req.method}:${req.headers.get('content-type') ?? ''}:${new URL(req.url!).pathname}`,
            }),
          ],
        },
        upload: {
          staticDir: path.resolve(dirname, `./${fileAccessMediaSlug}`),
          imageSizes: [{ name: 'thumbnail', height: 100, width: 100 }],
          transformers: [sharpTransformer()],
        },
        versions: true,
      },
      {
        slug: mediaWithFieldsSlug,
        fields: [
          {
            name: 'title',
            type: 'text',
            required: true,
          },
          {
            name: 'description',
            type: 'textarea',
          },
          {
            name: 'altText',
            label: 'Alt Text',
            type: 'text',
          },
          {
            name: 'caption',
            type: 'text',
          },
          {
            name: 'credit',
            label: 'Photo Credit',
            type: 'text',
          },
          {
            name: 'source',
            label: 'Source URL',
            type: 'text',
          },
          {
            name: 'category',
            type: 'select',
            options: ['Nature', 'Architecture', 'People', 'Abstract', 'Technology'],
          },
          {
            name: 'tags',
            type: 'text',
            hasMany: true,
          },
          {
            name: 'featured',
            label: 'Featured Image',
            type: 'checkbox',
          },
          {
            name: 'photographer',
            type: 'text',
            admin: {
              position: 'sidebar',
            },
          },
          {
            name: 'priority',
            type: 'select',
            options: ['Low', 'Medium', 'High'],
            defaultValue: 'Medium',
          },
          {
            name: 'shootDate',
            label: 'Shoot Date',
            type: 'date',
          },
          {
            name: 'location',
            type: 'group',
            fields: [
              {
                name: 'city',
                type: 'text',
              },
              {
                name: 'country',
                type: 'text',
              },
            ],
          },
          {
            name: 'dimensions',
            label: 'Original Dimensions',
            type: 'group',
            fields: [
              {
                name: 'widthCm',
                label: 'Width (cm)',
                type: 'number',
              },
              {
                name: 'heightCm',
                label: 'Height (cm)',
                type: 'number',
              },
            ],
          },
          {
            name: 'colorProfile',
            label: 'Color Profile',
            type: 'select',
            options: ['sRGB', 'Adobe RGB', 'ProPhoto RGB', 'CMYK'],
          },
          {
            name: 'license',
            type: 'select',
            options: ['All Rights Reserved', 'CC BY', 'CC BY-SA', 'CC BY-NC', 'Public Domain'],
          },
          {
            name: 'licenseUrl',
            label: 'License URL',
            type: 'text',
          },
          {
            name: 'notes',
            label: 'Internal Notes',
            type: 'textarea',
          },
          {
            name: 'rating',
            type: 'number',
            min: 1,
            max: 5,
          },
          {
            name: 'exifData',
            label: 'EXIF Data',
            type: 'group',
            fields: [
              {
                name: 'camera',
                type: 'text',
              },
              {
                name: 'lens',
                type: 'text',
              },
              {
                name: 'iso',
                label: 'ISO',
                type: 'number',
              },
              {
                name: 'aperture',
                type: 'text',
              },
              {
                name: 'shutterSpeed',
                label: 'Shutter Speed',
                type: 'text',
              },
            ],
          },
          {
            name: 'published',
            type: 'checkbox',
            defaultValue: false,
          },
        ],
        upload: {
          staticDir: path.resolve(dirname, './media'),
          crop: true,
          imageSizes: [
            { name: 'thumbnail', width: 300, height: 300 },
            { name: 'card', width: 768, height: 512 },
            { name: 'hero', width: 1920, height: 1080 },
            { name: 'carousel1', height: 100, width: 100 },
            { name: 'carousel2', height: 100, width: 150 },
            { name: 'carousel3', height: 150, width: 100 },
            { name: 'carousel4', height: 120, width: 200 },
            { name: 'carousel5', height: 200, width: 120 },
            { name: 'carousel6', height: 250, width: 250 },
            { name: 'carousel7', height: 180, width: 320 },
            { name: 'carousel8', height: 320, width: 180 },
            { name: 'carousel9', height: 300, width: 400 },
            { name: 'carousel10', height: 400, width: 300 },
            { name: 'carousel11', height: 200, width: 500 },
            { name: 'carousel12', height: 500, width: 200 },
            { name: 'carousel13', height: 360, width: 640 },
            { name: 'carousel14', height: 640, width: 360 },
            { name: 'carousel15', height: 128, width: 128 },
            { name: 'carousel16', height: 96, width: 96 },
            { name: 'carousel17', height: 64, width: 64 },
            { name: 'carousel18', height: 450, width: 800 },
            { name: 'carousel19', height: 800, width: 450 },
            { name: 'carousel20', height: 1000, width: 1000 },
          ],
          transformers: [sharpTransformer({ variants: { thumbnail: { crop: 'centre' } } })],
        },
      },
    ],
    serverURL: undefined,
    upload: {
      // debug: true,
      abortOnLimit: true,
      limits: {
        fileSize: 2_000_000, // 2MB
      },
    },
    typescript: {
      outputFile: path.resolve(dirname, 'payload-types.ts'),
    },
  },
  seed,
})
