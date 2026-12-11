import type {
  Adapter,
  ClientUploadsConfig,
  DeleteFile,
  GeneratedAdapter,
} from '@payloadcms/plugin-cloud-storage/types'

import type { R2StorageOptions } from './index.js'
import type { R2Bucket } from './types.js'

import { deleteFile } from './deleteFile.js'
import { getFile } from './getFile.js'
import { getHandleMultiPartUpload } from './handleMultiPartUpload.js'
import { createSegmentedUpload } from './segmentedUpload.js'
import { getR2Object, headR2Object } from './storedObject.js'
import { uploadFile } from './uploadFile.js'

interface CreateR2AdapterArgs {
  bucket: R2Bucket
  clientUploads?: ClientUploadsConfig
  collections: R2StorageOptions['collections']
  copyCredentials?: R2StorageOptions['copyCredentials']
  useCompositePrefixes?: boolean
}

export function createR2Adapter({
  bucket,
  clientUploads,
  collections,
  copyCredentials,
  useCompositePrefixes = false,
}: CreateR2AdapterArgs): Adapter {
  const access = typeof clientUploads === 'object' ? clientUploads.access : undefined
  const handleMultiPartUpload = getHandleMultiPartUpload({
    access,
    bucket,
    collections,
    useCompositePrefixes,
  })
  const uploadInstructions: NonNullable<GeneratedAdapter['uploadInstructions']> = {
    adminHandler: {
      path: '@payloadcms/storage-r2/client#R2ClientUploadHandler',
    },
    enabled: Boolean(clientUploads),
    endpoint: {
      handler: handleMultiPartUpload,
      path: '/storage-r2-multi-part-upload',
    },
    generate: ({ filename, filesize, mimeType }) => ({
      name: 'uploadToR2',
      type: 'dispatch',
      file: {
        filename,
        mimeType,
        size: filesize,
        uploadReference: {},
      },
    }),
    requiresUploadReceipt: true,
    useInAdmin: true,
  }

  const deleteStoredFile: DeleteFile = ({ storageFilePath }) =>
    deleteFile({ bucket, storageFilePath })

  return ({ collection, prefix = '' }): GeneratedAdapter => ({
    name: 'r2',
    uploadInstructions: {
      ...uploadInstructions,
      // Segments are sent to the endpoint above, which is only registered with `clientUploads`.
      segmented: createSegmentedUpload({
        access,
        bucket,
        collectionPrefix: prefix,
        endpointHandler: handleMultiPartUpload,
        useCompositePrefixes,
      }),
    },

    copyFile: async ({ from, req, to }) => {
      if (!copyCredentials) {
        throw new Error('R2 file copy requires S3 API credentials')
      }

      const [{ S3 }, { copyS3File }] = await Promise.all([
        import('@aws-sdk/client-s3'),
        import('@payloadcms/storage-s3/copy-file'),
      ])
      const client = new S3({
        credentials: {
          accessKeyId: copyCredentials.accessKeyId,
          secretAccessKey: copyCredentials.secretAccessKey,
        },
        endpoint: `https://${copyCredentials.accountId}.r2.cloudflarestorage.com`,
        region: 'auto',
      })

      try {
        await copyS3File({ bucket: copyCredentials.bucket, client, from, req, to })
      } finally {
        client.destroy()
      }
    },

    deleteFile: deleteStoredFile,
    handleDelete: deleteStoredFile,

    handleUpload: ({ file, storageFilePath }) =>
      uploadFile({
        bucket,
        buffer: file.buffer,
        mimeType: file.mimeType,
        storageFilePath,
      }),

    getObject: ({ objectVersion, range, signal, storageFilePath }) =>
      getR2Object({ bucket, objectVersion, range, signal, storageFilePath }),
    headObject: ({ storageFilePath }) => headR2Object({ bucket, storageFilePath }),

    staticHandler: (
      req,
      { doc, headers, params: { filename, isOriginal, operation, uploadReference } },
    ) =>
      getFile({
        bucket,
        collection,
        doc,
        filename,
        incomingHeaders: headers,
        isOriginal,
        operation,
        prefix,
        req,
        uploadReference,
        useCompositePrefixes,
      }),
  })
}
