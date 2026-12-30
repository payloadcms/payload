import type { ContainerClient } from '@azure/storage-blob'
import type {
  Adapter,
  ClientUploadsConfig,
  DeleteFile,
  GeneratedAdapter,
} from '@payloadcms/plugin-cloud-storage/types'

import { copyAzureFile } from './copyFile.js'
import { deleteFile } from './deleteFile.js'
import { generateUploadInstructions } from './generateUploadInstructions.js'
import { generateURL } from './generateURL.js'
import { getFile } from './getFile.js'
import { isClientUploadAllowed } from './isClientUploadAllowed.js'
import { createSegmentedUpload } from './segmentedUpload.js'
import { getAzureObject, headAzureObject } from './storedObject.js'
import { uploadFile } from './uploadFile.js'

interface CreateAzureAdapterArgs {
  allowContainerCreate: boolean
  baseURL: string
  clientUploads?: ClientUploadsConfig
  containerName: string
  createContainerIfNotExists: () => Promise<void> | void
  getStorageClient: () => ContainerClient
  useCompositePrefixes?: boolean
}

export function createAzureAdapter({
  allowContainerCreate,
  baseURL,
  clientUploads,
  containerName,
  createContainerIfNotExists,
  getStorageClient,
  useCompositePrefixes = false,
}: CreateAzureAdapterArgs): Adapter {
  const clientUploadsAccess = typeof clientUploads === 'object' ? clientUploads.access : undefined

  const deleteStoredFile: DeleteFile = ({ storageFilePath }) =>
    deleteFile({ client: getStorageClient(), storageFilePath })

  return ({ collection, prefix = '' }): GeneratedAdapter => ({
    name: 'azure',
    supportsTempFiles: true,

    copyFile: ({ from, req, to }) => copyAzureFile({ client: getStorageClient(), from, req, to }),
    deleteFile: deleteStoredFile,

    getObject: ({ objectVersion, range, signal, storageFilePath }) =>
      getAzureObject({ client: getStorageClient(), objectVersion, range, signal, storageFilePath }),
    headObject: ({ storageFilePath }) =>
      headAzureObject({ client: getStorageClient(), storageFilePath }),

    generateURL: ({ filename, prefix: urlPrefix = '' }) =>
      generateURL({
        baseURL,
        collectionPrefix: prefix,
        containerName,
        filename,
        prefix: urlPrefix,
        useCompositePrefixes,
      }),

    uploadInstructions: {
      adminHandler: {
        path: '@payloadcms/storage-azure/client#AzureClientUploadHandler',
      },
      enabled: Boolean(clientUploads) && isClientUploadAllowed(collection),
      generate: generateUploadInstructions({
        access: clientUploadsAccess,
        collectionPrefix: prefix,
        containerName,
        getStorageClient,
        useCompositePrefixes,
      }),
      requiresUploadReceipt: true,
      segmented: createSegmentedUpload({
        access: clientUploadsAccess,
        collectionPrefix: prefix,
        containerName,
        getStorageClient,
        useCompositePrefixes,
      }),
      useInAdmin: true,
    },

    handleDelete: deleteStoredFile,

    handleUpload: async ({ data, file, storageFilePath }) => {
      await uploadFile({
        buffer: file.buffer,
        client: getStorageClient(),
        mimeType: file.mimeType,
        storageFilePath,
        tempFilePath: file.tempFilePath,
      })

      return data
    },

    staticHandler: (
      req,
      { doc, headers, params: { filename, isOriginal, operation, uploadReference } },
    ) =>
      getFile({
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

    ...(allowContainerCreate && { onInit: createContainerIfNotExists }),
  })
}
