import type { Endpoint } from '../../config/types.js'
import type { PayloadRequest } from '../../types/index.js'
import type { UploadInstructions, UploadInstructionsRequest } from '../types.js'

import { APIError } from '../../errors/index.js'
import { assertClientUploadAccess } from '../assertClientUploadAccess.js'
import { checkFileMetadataRestrictions } from '../checkFileRestrictions.js'
import { getClientUploadLocale, verifyClientUploadReceipt } from '../clientUploadReceipt.js'
import { uploadRequiresServerValidation } from '../getFileTypeIdentity.js'
import {
  deleteStagedFile,
  generateStagedUploadInstructions,
  uploadStagedFile,
} from '../stagedUpload.js'

const bytesToMB = (bytes: number) => bytes / 1024 / 1024

const isUploadInstructionsRequest = (upload: unknown): upload is UploadInstructionsRequest =>
  typeof upload === 'object' &&
  upload !== null &&
  'collectionSlug' in upload &&
  typeof upload.collectionSlug === 'string' &&
  (!('docPrefix' in upload) ||
    upload.docPrefix === undefined ||
    typeof upload.docPrefix === 'string') &&
  'filename' in upload &&
  typeof upload.filename === 'string' &&
  'filesize' in upload &&
  typeof upload.filesize === 'number' &&
  Number.isSafeInteger(upload.filesize) &&
  upload.filesize >= 0 &&
  'mimeType' in upload &&
  typeof upload.mimeType === 'string'

export const getUploadInstructions = async ({
  overrideAccess = false,
  req,
  ...upload
}: {
  overrideAccess?: boolean
  req: PayloadRequest
} & UploadInstructionsRequest): Promise<UploadInstructions> => {
  const collection = req.payload.collections[upload.collectionSlug]
  const uploadConfig = collection?.config?.upload

  if (!overrideAccess) {
    await assertClientUploadAccess({ collectionSlug: upload.collectionSlug, req })
  }

  if (!uploadConfig) {
    throw new APIError(`Upload collection ${upload.collectionSlug} was not found`, 400)
  }

  getClientUploadLocale({ collectionSlug: upload.collectionSlug, req })

  const filesizeLimit = req.payload.config.upload.limits?.fileSize
  if (filesizeLimit && upload.filesize > filesizeLimit) {
    throw new APIError(
      `Exceeded file size limit. Limit: ${bytesToMB(filesizeLimit).toFixed(2)}MB, got: ${bytesToMB(upload.filesize).toFixed(2)}MB`,
      400,
    )
  }

  const uploadInstructions = uploadConfig.uploadInstructions
  const requiresServerValidation = uploadRequiresServerValidation({
    allowRestrictedFileTypes: uploadConfig.allowRestrictedFileTypes,
    filename: upload.filename,
    mimeType: upload.mimeType,
  })

  await checkFileMetadataRestrictions({
    collection: collection.config,
    filename: upload.filename,
    filesize: upload.filesize,
    mimeType: upload.mimeType,
    req,
  })

  if (uploadInstructions && requiresServerValidation) {
    throw new APIError('SVG and XML files must be uploaded with the document through Payload.', 400)
  }

  if (!uploadInstructions) {
    return generateStagedUploadInstructions({ ...upload, req })
  }

  const instructions = await uploadInstructions.generate({ ...upload, overrideAccess, req })
  // A dispatch handler can obtain its receipt during transfer. HTTP uploads submit this reference unchanged.
  if (uploadConfig.localized && instructions.type === 'http') {
    verifyClientUploadReceipt({
      collectionSlug: upload.collectionSlug,
      filename: instructions.file.filename,
      req,
      signedReceipt: instructions.file.uploadReference.signedReceipt,
    })
  }
  return instructions
}

export const uploadInstructionsEndpoint: Endpoint = {
  handler: async (req) => {
    if (!req.json) {
      throw new APIError('Content-Type expected to be application/json', 400)
    }

    const upload: unknown = await req.json()
    if (!isUploadInstructionsRequest(upload)) {
      throw new APIError('Invalid upload instructions request', 400)
    }

    return Response.json(
      await getUploadInstructions({
        collectionSlug: upload.collectionSlug,
        docPrefix: upload.docPrefix,
        filename: upload.filename,
        filesize: upload.filesize,
        mimeType: upload.mimeType,
        req,
      }),
    )
  },
  method: 'post',
  path: '/upload-instructions',
}

/**
 * Stores or removes temporary files when no adapter-specific upload instructions are available.
 * PUT keeps the file until it is used in a document request.
 * DELETE removes a file the client no longer needs.
 */
export const stagedUploadEndpoints: Endpoint[] = [
  {
    handler: uploadStagedFile,
    method: 'put',
    path: '/upload-instructions/:uploadId',
  },
  {
    handler: deleteStagedFile,
    method: 'delete',
    path: '/upload-instructions/:uploadId',
  },
]
