import type { CollectionConfig } from '../collections/config/types.js'
import type { Config } from '../config/types.js'
import type { Field } from '../fields/config/types.js'
import type { SanitizedUploadConfig } from './types.js'

import { generateFilePathOrURL } from './generateFilePathOrURL.js'
import { shouldRequestOriginal } from './isOriginalFileRequest.js'
import { mimeTypeValidator } from './mimeTypeValidator.js'
import { getTransformStateSchema } from './transformState/transformStateSchema.js'
import { validateTransformState } from './transformState/validateTransformState.js'
import { validateUploadFilename } from './validateUploadFilename.js'

const disabledFromImageSize = (
  sizeAdmin: { disabled?: { column?: boolean; filter?: boolean; groupBy?: boolean } } | undefined,
): { disabled: { column: boolean; filter: boolean; groupBy: boolean } } => {
  return {
    disabled: {
      column: sizeAdmin?.disabled?.column ?? false,
      filter: sizeAdmin?.disabled?.filter ?? false,
      groupBy: sizeAdmin?.disabled?.groupBy ?? false,
    },
  }
}

type Options = {
  collection: CollectionConfig
  config: Config
}

export const getBaseUploadFields = ({ collection, config }: Options): Field[] => {
  // `variants` only exists once a transformer (e.g. Sharp) has written it back during init.
  const uploadOptions: Partial<SanitizedUploadConfig> =
    typeof collection.upload === 'object' ? collection.upload : {}

  const mimeType: Field = {
    name: 'mimeType',
    type: 'text',
    admin: {
      hidden: true,
      readOnly: true,
    },
    label: 'MIME Type',
  }

  const thumbnailURL: Field = {
    name: 'thumbnailURL',
    type: 'text',
    admin: {
      hidden: true,
      readOnly: true,
    },
    hooks: {
      afterRead: [
        ({ originalDoc, req }) => {
          const adminThumbnail =
            typeof collection.upload !== 'boolean' ? collection.upload?.adminThumbnail : undefined

          if (typeof adminThumbnail === 'function') {
            return adminThumbnail({ doc: originalDoc })
          }

          return generateFilePathOrURL({
            collectionSlug: collection.slug,
            config,
            filename:
              typeof adminThumbnail === 'string'
                ? (originalDoc.variants?.[adminThumbnail]?.filename as string)
                : undefined,
            relative: false,
            serverURL: req.payload.config.serverURL,
            urlOrPath:
              typeof adminThumbnail === 'string'
                ? (originalDoc.variants?.[adminThumbnail]?.url as string)
                : undefined,
          })
        },
      ],
    },
    label: 'Thumbnail URL',
  }

  const width: Field = {
    name: 'width',
    type: 'number',
    admin: {
      hidden: true,
      readOnly: true,
    },
    label: ({ t }) => t('upload:width'),
  }

  const height: Field = {
    name: 'height',
    type: 'number',
    admin: {
      hidden: true,
      readOnly: true,
    },
    label: ({ t }) => t('upload:height'),
  }

  const filesize: Field = {
    name: 'filesize',
    type: 'number',
    admin: {
      hidden: true,
      readOnly: true,
    },
    label: ({ t }) => t('upload:fileSize'),
  }

  // Set only by core, and only to `false`, for a file entry with no stored object. A missing value
  // means stored. `sanitizeUploadData` drops client input. Like `_objectKey`, it is not
  // field-level `hidden`, because that would remove it before the URL hooks can read it.
  const storedField: Field = {
    name: '_stored',
    type: 'checkbox',
    admin: { disabled: true, hidden: true, readOnly: true },
  }

  // Facts read from the stored file by the configured metadata extractors. Only core writes it,
  // through `writeFileMetadata`. The operations drop client input, also with `overrideAccess`.
  // Shared across locales, like the other file fields.
  const metadataField: Field = {
    name: '_metadata',
    type: 'json',
    admin: { disabled: true },
    defaultValue: null,
    interfaceName: 'FileMetadata',
    jsonSchema: {
      fileMatch: ['payload://upload-file-metadata'],
      schema: { anyOf: [{ type: 'object', additionalProperties: true }, { type: 'null' }] },
      uri: 'payload://upload-file-metadata',
    },
    label: 'Metadata',
  }

  const filename: Field = {
    name: 'filename',
    type: 'text',
    admin: {
      disabled: { bulkEdit: true },
      hidden: true,
      readOnly: true,
    },
    index: true,
    label: ({ t }) => t('upload:fileName'),
    validate: validateUploadFilename,
  }

  // Only set unique: true if the collection does not have a compound index
  if (
    collection.upload === true ||
    (typeof collection.upload === 'object' && !collection.upload.filenameCompoundIndex)
  ) {
    filename.unique = true
  }

  const url: Field = {
    name: 'url',
    type: 'text',
    admin: {
      hidden: true,
      readOnly: true,
    },
    label: 'URL',
  }

  let uploadFields: Field[] = [
    {
      ...url,
      hooks: {
        afterRead: [
          ({ data, originalDoc, req, value }) =>
            generateFilePathOrURL({
              collectionSlug: collection.slug,
              config,
              filename: data?.filename || originalDoc?.filename,
              relative: false,
              serverURL: req.payload.config.serverURL,
              urlOrPath: value,
            }),
        ],
        beforeChange: [
          ({ collection, data, originalDoc, req, value }) =>
            generateFilePathOrURL({
              collectionSlug: collection?.slug as string,
              config,
              filename: data?.filename || originalDoc?.filename,
              relative: true,
              serverURL: req.payload.config.serverURL,
              urlOrPath: value,
            }),
        ],
      },
    },
    thumbnailURL,
    filename,
    mimeType,
    filesize,
    width,
    height,
    storedField,
    metadataField,
    {
      name: '_transforms',
      type: 'json',
      admin: { disabled: true },
      hooks: {
        beforeChange: [
          ({ operation, value }) => {
            const isEmptyObject =
              value &&
              typeof value === 'object' &&
              !Array.isArray(value) &&
              !Object.keys(value).length

            return isEmptyObject || (operation === 'create' && value === undefined) ? null : value
          },
        ],
      },
      interfaceName: 'UploadTransforms',
      jsonSchema: {
        fileMatch: ['payload://upload-transforms'],
        schema: getTransformStateSchema({ transformers: config.upload?.transformers ?? [] }),
        uri: 'payload://upload-transforms',
      },
      label: 'Transforms',
      validate: validateTransformState,
    },
    {
      name: 'original',
      type: 'group',
      admin: {
        hidden: true,
        readOnly: true,
      },
      fields: [
        { ...filename, unique: false },
        {
          ...url,
          hooks: {
            afterRead: [
              ({ data, originalDoc, req, value }) => {
                return generateFilePathOrURL({
                  collectionSlug: collection.slug,
                  config,
                  filename: data?.original?.filename || originalDoc?.original?.filename,
                  isOriginal: shouldRequestOriginal({ doc: data ?? originalDoc }),
                  relative: false,
                  serverURL: req.payload.config.serverURL,
                  urlOrPath: value,
                })
              },
            ],
            beforeChange: [
              ({ data, originalDoc, req, value }) => {
                return generateFilePathOrURL({
                  collectionSlug: collection.slug,
                  config,
                  filename: data?.original?.filename || originalDoc?.original?.filename,
                  isOriginal: shouldRequestOriginal({ doc: data ?? originalDoc }),
                  relative: true,
                  serverURL: req.payload.config.serverURL,
                  urlOrPath: value,
                })
              },
            ],
          },
        },
        mimeType,
        filesize,
        width,
        height,
        {
          name: 'prefix',
          type: 'text',
          admin: { disabled: true, hidden: true, readOnly: true },
        },
        {
          name: '_objectKey',
          type: 'text',
          admin: { disabled: true, hidden: true, readOnly: true },
        },
        storedField,
      ],
    },
  ]

  // Add focal point fields if not disabled
  if (
    uploadOptions.focalPoint !== false ||
    uploadOptions.variants ||
    uploadOptions.hasImageAdjustments
  ) {
    uploadFields = uploadFields.concat(
      ['focalX', 'focalY'].map((name) => {
        return {
          name,
          type: 'number',
          admin: {
            disabled: { column: true, filter: true, groupBy: true },
            hidden: true,
          },
        }
      }),
    )
  }

  if (uploadOptions.mimeTypes) {
    mimeType.validate = mimeTypeValidator(uploadOptions.mimeTypes)
  }

  if (uploadOptions.variants) {
    uploadFields = uploadFields.concat([
      {
        name: 'variants',
        type: 'group',
        admin: {
          hidden: true,
        },
        fields: uploadOptions.variants.map((size) => ({
          name: size.name,
          type: 'group',
          admin: {
            hidden: true,
            ...disabledFromImageSize(size.admin),
          },
          fields: [
            {
              ...url,
              admin: {
                ...url.admin,
                ...disabledFromImageSize(size.admin),
              },
              hooks: {
                afterRead: [
                  ({ collection, data, originalDoc, req, value }) =>
                    generateFilePathOrURL({
                      collectionSlug: collection?.slug as string,
                      config,
                      filename:
                        data?.variants?.[size.name]?.filename ||
                        originalDoc?.variants?.[size.name]?.filename,
                      relative: false,
                      serverURL: req.payload.config.serverURL,
                      urlOrPath: value,
                    }),
                ],
                beforeChange: [
                  ({ collection, data, originalDoc, req, value }) =>
                    generateFilePathOrURL({
                      collectionSlug: collection?.slug as string,
                      config,
                      filename:
                        data?.variants?.[size.name]?.filename ||
                        originalDoc?.variants?.[size.name]?.filename,
                      relative: true,
                      serverURL: req.payload.config.serverURL,
                      urlOrPath: value,
                    }),
                ],
              },
            },
            {
              ...width,
              admin: {
                ...width.admin,
                ...disabledFromImageSize(size.admin),
              },
            },
            {
              ...height,
              admin: {
                ...height.admin,
                ...disabledFromImageSize(size.admin),
              },
            },
            {
              ...mimeType,
              admin: {
                ...mimeType.admin,
                ...disabledFromImageSize(size.admin),
              },
              // `upload.mimeTypes` limits the files a user can upload. A variant is a transformer's
              // output: it may use another format, and a variant built on request has no MIME type yet.
              validate: undefined,
            },
            {
              ...filesize,
              admin: {
                ...filesize.admin,
                ...disabledFromImageSize(size.admin),
              },
            },
            {
              ...filename,
              admin: {
                ...filename.admin,
                ...disabledFromImageSize(size.admin),
              },
              unique: false,
            },
            {
              name: 'prefix',
              type: 'text',
              admin: { disabled: true, hidden: true, readOnly: true },
            },
            {
              name: '_objectKey',
              type: 'text',
              admin: { disabled: true, hidden: true, readOnly: true },
            },
            storedField,
          ],
          label: size.name,
        })),
        label: ({ t }) => t('upload:sizes'),
      },
    ])
  }
  return uploadFields
}
