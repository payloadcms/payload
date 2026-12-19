import type { S3, S3ClientConfig } from '@aws-sdk/client-s3'
import type {
  Adapter,
  ClientUploadsConfig,
  DeleteFile,
  GeneratedAdapter,
} from '@payloadcms/plugin-cloud-storage/types'

import type { SignedDownloadsConfig } from './getFile.js'

import { generateUploadInstructions } from './generateUploadInstructions.js'
import { generateURL } from './generateURL.js'
import { createSegmentedUpload } from './segmentedUpload.js'

interface CreateS3AdapterArgs {
  acl?: 'private' | 'public-read'
  bucket: string
  clientUploads?: ClientUploadsConfig
  config: S3ClientConfig
  getStorageClient: () => S3
  signedDownloads: SignedDownloadsConfig
  useCompositePrefixes?: boolean
}

export function createS3Adapter({
  acl,
  bucket,
  clientUploads,
  config,
  getStorageClient,
  signedDownloads,
  useCompositePrefixes = false,
}: CreateS3AdapterArgs): Adapter {
  const clientUploadsAccess = typeof clientUploads === 'object' ? clientUploads.access : undefined

  const deleteStoredFile: DeleteFile = async ({ storageFilePath }) => {
    const { deleteFile } = await import('./deleteFile.js')
    return deleteFile({ bucket, client: getStorageClient(), storageFilePath })
  }

  return ({ collection, prefix = '' }): GeneratedAdapter => ({
    name: 's3',
    supportsTempFiles: true,

    copyFile: async ({ from, req, to }) => {
      const { copyS3File } = await import('./copyFile.js')
      await copyS3File({ acl, bucket, client: getStorageClient(), from, req, to })
    },
    deleteFile: deleteStoredFile,

    getObject: async ({ objectVersion, range, signal, storageFilePath }) => {
      const { getS3Object } = await import('./storedObject.js')
      return getS3Object({
        bucket,
        client: getStorageClient(),
        objectVersion,
        range,
        signal,
        storageFilePath,
      })
    },
    headObject: async ({ storageFilePath }) => {
      const { headS3Object } = await import('./storedObject.js')
      return headS3Object({ bucket, client: getStorageClient(), storageFilePath })
    },

    generateURL: ({ filename, prefix: urlPrefix = '' }) =>
      generateURL({
        bucket,
        collectionPrefix: prefix,
        endpoint: config.endpoint,
        filename,
        prefix: urlPrefix,
        useCompositePrefixes,
      }),

    uploadInstructions: {
      enabled: Boolean(clientUploads),
      generate: generateUploadInstructions({
        access: clientUploadsAccess,
        acl,
        bucket,
        collectionPrefix: prefix,
        getStorageClient,
        useCompositePrefixes,
      }),
      requiresUploadReceipt: true,
      segmented: createSegmentedUpload({
        access: clientUploadsAccess,
        acl,
        bucket,
        collectionPrefix: prefix,
        getStorageClient,
        useCompositePrefixes,
      }),
      useInAdmin: true,
    },

    // Helpers below dynamic-import their @aws-sdk dependencies so the SDK only
    // loads on the first request that actually needs it.
    handleDelete: deleteStoredFile,

    handleUpload: async ({ data, file, storageFilePath }) => {
      const { uploadFile } = await import('./uploadFile.js')
      await uploadFile({
        acl,
        bucket,
        buffer: file.buffer,
        client: getStorageClient(),
        mimeType: file.mimeType,
        storageFilePath,
        tempFilePath: file.tempFilePath,
      })

      return data
    },

    staticHandler: async (
      req,
      { doc, headers, params: { filename, isOriginal, operation, uploadReference } },
    ) => {
      const { getFile } = await import('./getFile.js')
      return getFile({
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
        signedDownloads,
        uploadReference,
        useCompositePrefixes,
      })
    },
  })
}
