import type { Storage } from '@google-cloud/storage'
import type {
  Adapter,
  ClientUploadsConfig,
  DeleteFile,
  GeneratedAdapter,
} from '@payloadcms/plugin-cloud-storage/types'

import { copyGcsFile } from './copyFile.js'
import { deleteFile } from './deleteFile.js'
import { generateUploadInstructions } from './generateUploadInstructions.js'
import { generateURL } from './generateURL.js'
import { getFile } from './getFile.js'
import { createSegmentedUpload } from './segmentedUpload.js'
import { getGCSObject, headGCSObject } from './storedObject.js'
import { uploadFile } from './uploadFile.js'

interface CreateGcsAdapterArgs {
  acl?: 'Private' | 'Public'
  bucket: string
  clientUploads?: ClientUploadsConfig
  getStorageClient: () => Storage
  useCompositePrefixes?: boolean
}

export function createGcsAdapter({
  acl,
  bucket,
  clientUploads,
  getStorageClient,
  useCompositePrefixes = false,
}: CreateGcsAdapterArgs): Adapter {
  const deleteStoredFile: DeleteFile = ({ storageFilePath }) =>
    deleteFile({ bucket, client: getStorageClient(), storageFilePath })

  const clientUploadsAccess = typeof clientUploads === 'object' ? clientUploads.access : undefined

  return ({ collection, prefix = '' }): GeneratedAdapter => ({
    name: 'gcs',

    copyFile: ({ from, req, to }) =>
      copyGcsFile({ acl, bucket, client: getStorageClient(), from, req, to }),
    deleteFile: deleteStoredFile,

    generateURL: ({ filename, prefix: urlPrefix = '' }) =>
      generateURL({
        bucket,
        client: getStorageClient(),
        collectionPrefix: prefix,
        filename,
        prefix: urlPrefix,
        useCompositePrefixes,
      }),

    uploadInstructions: {
      enabled: Boolean(clientUploads),
      generate: generateUploadInstructions({
        access: clientUploadsAccess,
        bucket,
        collectionPrefix: prefix,
        getStorageClient,
        useCompositePrefixes,
      }),
      requiresUploadReceipt: true,
      segmented: createSegmentedUpload({
        access: clientUploadsAccess,
        bucket,
        collectionPrefix: prefix,
        getStorageClient,
        useCompositePrefixes,
      }),
      useInAdmin: true,
    },

    handleDelete: deleteStoredFile,

    handleUpload: async ({ data, file, storageFilePath }) => {
      await uploadFile({
        acl,
        bucket,
        buffer: file.buffer,
        client: getStorageClient(),
        mimeType: file.mimeType,
        storageFilePath,
      })

      return data
    },

    getObject: ({ objectVersion, range, signal, storageFilePath }) =>
      getGCSObject({
        bucket,
        client: getStorageClient(),
        objectVersion,
        range,
        signal,
        storageFilePath,
      }),
    headObject: ({ storageFilePath }) =>
      headGCSObject({ bucket, client: getStorageClient(), storageFilePath }),

    staticHandler: (
      req,
      { doc, headers, params: { filename, isOriginal, operation, uploadReference } },
    ) =>
      getFile({
        bucket,
        client: getStorageClient(),
        collection,
        collectionPrefix: prefix,
        doc,
        filename,
        incomingHeaders: headers,
        isOriginal,
        operation,
        req,
        uploadReference,
        useCompositePrefixes,
      }),
  })
}
