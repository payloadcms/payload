import type {
  Adapter,
  ClientUploadsConfig,
  DeleteFile,
  GeneratedAdapter,
} from '@payloadcms/plugin-cloud-storage/types'

import {
  buildUploadStoragePathData,
  resolveSignedURLKey,
} from '@payloadcms/plugin-cloud-storage/utilities'
import { generateClientTokenFromReadWriteToken } from '@vercel/blob/client'
import {
  assertClientUploadAllowed,
  assertUploadInstructionsAccess,
  createClientUploadReceipt,
} from 'payload/internal'

import type { VercelBlobCollectionSource } from './authorizeFileOverwrite.js'

import { authorizeClientOverwrite } from './authorizeFileOverwrite.js'
import { copyVercelBlobFile } from './copyFile.js'
import { deleteFile } from './deleteFile.js'
import { generateURL } from './generateURL.js'
import { getFile } from './getFile.js'
import { createSegmentedUpload } from './segmentedUpload.js'
import { getBlobObject, headBlobObject } from './storedObject.js'
import { uploadFile } from './uploadFile.js'

interface CreateVercelBlobAdapterArgs {
  access: 'public'
  addRandomSuffix?: boolean
  baseUrl: string
  cacheControlMaxAge: number
  clientUploads?: ClientUploadsConfig
  collectionSources: VercelBlobCollectionSource[]
  token: string
  useCompositePrefixes?: boolean
}

export function createVercelBlobAdapter({
  access,
  addRandomSuffix,
  baseUrl,
  cacheControlMaxAge,
  clientUploads,
  collectionSources,
  token,
  useCompositePrefixes = false,
}: CreateVercelBlobAdapterArgs): Adapter {
  const clientUploadsAccess = typeof clientUploads === 'object' ? clientUploads.access : undefined
  const deleteStoredFile: DeleteFile = ({ storageFilePath }) =>
    deleteFile({ baseUrl, storageFilePath, token })

  return ({ collection, prefix = '' }): GeneratedAdapter => ({
    name: 'vercel-blob',

    copyFile: ({ from, req, to }) =>
      copyVercelBlobFile({ access, cacheControlMaxAge, from, req, to, token }),
    deleteFile: deleteStoredFile,

    uploadInstructions: {
      adminHandler: {
        path: '@payloadcms/storage-vercel-blob/client#VercelBlobClientUploadHandler',
      },
      enabled: Boolean(clientUploads),
      generate: async ({
        collectionSlug,
        docPrefix,
        filename,
        filesize,
        mimeType,
        overrideAccess,
        req,
      }) => {
        if (!overrideAccess) {
          await assertUploadInstructionsAccess({ access: clientUploadsAccess, collectionSlug, req })
        }

        assertClientUploadAllowed({ collection, filename, mimeType })

        const requested = buildUploadStoragePathData({
          collectionPrefix: prefix,
          docPrefix,
          filename,
          useCompositePrefixes,
        })
        const allowOverwrite = collection.versions
          ? false
          : await authorizeClientOverwrite({
              collectionPrefix: prefix,
              collectionSources,
              overrideAccess,
              req,
              requestedCollectionSlug: collectionSlug,
              requestedFilename: requested.sanitizedFilename,
              requestedStorageFilePath: requested.storageFilePath,
            })
        const resolved = allowOverwrite
          ? {
              ...requested,
              uploadReference: {
                prefix: requested.sanitizedDocPrefix,
                signedReceipt: createClientUploadReceipt({
                  allowOverwrite: true,
                  collectionSlug,
                  filename: requested.sanitizedFilename,
                  filePrefix: requested.sanitizedDocPrefix,
                  req,
                  storageFilePath: requested.storageFilePath,
                }),
              },
            }
          : await resolveSignedURLKey({
              collectionPrefix: prefix,
              collectionSlug,
              docPrefix,
              filename,
              req,
              useCompositePrefixes,
            })

        return {
          name: 'uploadToVercelBlob',
          type: 'dispatch',
          data: {
            pathname: resolved.storageFilePath,
            token: await generateClientTokenFromReadWriteToken({
              addRandomSuffix: false,
              allowedContentTypes: mimeType ? [mimeType] : undefined,
              ...(allowOverwrite && { allowOverwrite: true }),
              cacheControlMaxAge,
              maximumSizeInBytes: filesize,
              pathname: resolved.storageFilePath,
              token,
            }),
          },
          file: {
            filename: resolved.sanitizedFilename,
            mimeType,
            size: filesize,
            uploadReference: resolved.uploadReference,
          },
        }
      },
      requiresUploadReceipt: true,
      // Sessions upload straight to Vercel Blob, so they follow the `clientUploads` setting.
      segmented: clientUploads
        ? createSegmentedUpload({
            access: clientUploadsAccess,
            baseUrl,
            blobAccess: access,
            cacheControlMaxAge,
            collectionPrefix: prefix,
            token,
            useCompositePrefixes,
          })
        : undefined,
      useInAdmin: true,
    },

    generateURL: ({ filename, prefix: urlPrefix = '' }) =>
      generateURL({
        baseUrl,
        collectionPrefix: prefix,
        filename,
        prefix: urlPrefix,
        useCompositePrefixes,
      }),

    getObject: ({ objectVersion, range, signal, storageFilePath }) =>
      getBlobObject({ baseUrl, objectVersion, range, signal, storageFilePath }),
    handleDelete: deleteStoredFile,
    headObject: ({ storageFilePath }) => headBlobObject({ baseUrl, storageFilePath, token }),

    handleUpload: async ({ data, file: { buffer, mimeType }, storageFilePath }) => {
      const result = await uploadFile({
        access,
        addRandomSuffix,
        buffer,
        cacheControlMaxAge,
        mimeType,
        storageFilePath,
        token,
      })

      if (result.filename) {
        data.filename = result.filename
      }

      return data
    },

    staticHandler: (
      req,
      { doc, headers, params: { filename, isOriginal, operation, uploadReference } },
    ) =>
      getFile({
        baseUrl,
        cacheControlMaxAge,
        collection,
        collectionPrefix: prefix,
        doc,
        filename,
        incomingHeaders: headers,
        isOriginal,
        operation,
        req,
        token,
        uploadReference,
        useCompositePrefixes,
      }),
  })
}
