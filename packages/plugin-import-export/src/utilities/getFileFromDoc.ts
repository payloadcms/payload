import type { CollectionConfig, FileData, PayloadRequest, UploadConfig } from 'payload'

import { FileRetrievalError, getFileByPath } from 'payload'
import { downloadFileToBuffer } from 'payload/internal'
import { formatAdminURL } from 'payload/shared'

type Args = {
  collectionConfig: CollectionConfig
  doc: { filename: string; mimeType?: string; url?: string }
  req: PayloadRequest
}

type Result = {
  data: Buffer
  mimetype: string
}

/**
 * Retrieves file data from an uploaded document, handling both local storage
 * and cloud storage (S3, Azure, GCS, etc.) scenarios correctly.
 *
 * This function uses the same pattern as Payload's internal file retrieval:
 * - For local storage: reads directly from disk (efficient, no HTTP roundtrip)
 * - For cloud storage: fetches via Payload's file endpoint, which triggers
 *   the storage adapter's staticHandler to serve the file
 */
export const getFileFromDoc = async ({ collectionConfig, doc, req }: Args): Promise<Result> => {
  const uploadConfig: UploadConfig =
    typeof collectionConfig.upload === 'object' ? collectionConfig.upload : {}
  const disableLocalStorage = uploadConfig.disableLocalStorage ?? false
  const staticDir = uploadConfig.staticDir || collectionConfig.slug

  const serverURL = req.payload.config.serverURL
  const isLocalFile = (serverURL && doc.url?.startsWith(serverURL)) || doc.url?.startsWith('/')

  if (!disableLocalStorage && isLocalFile && doc.filename) {
    // Local storage enabled - read directly from disk (efficient, no HTTP roundtrip)
    const filePath = `${staticDir}/${doc.filename}`
    const file = await getFileByPath(filePath)

    if (!file) {
      throw new Error(`File not found at path: ${filePath}`)
    }

    const mimetype = file.mimetype || doc.mimeType

    if (!mimetype) {
      throw new FileRetrievalError(req.t, `Unable to determine mimetype for file: ${doc.filename}`)
    }

    return {
      data: file.data,
      mimetype,
    }
  }

  if (doc.filename && doc.url) {
    // Cloud storage or external - fetch via Payload's file endpoint
    // downloadFileToBuffer sends the request through Payload's handler chain (including the storage
    // adapter). It sends no cookies, because the URL below is absolute and an absolute URL is
    // never a trusted origin.

    // For relative URLs, construct a full URL using formatAdminURL which properly
    // handles serverURL, basePath, and other config. This is important in job contexts
    // where request headers may not be available for URL construction.
    // Use serverURL from config, falling back to req.origin for local/job requests.
    const fileUrl = doc.url.startsWith('http')
      ? doc.url
      : formatAdminURL({
          apiRoute: '',
          path: doc.url as `/${string}`,
          serverURL: serverURL || req.origin,
        })

    const file = await downloadFileToBuffer({
      data: { filename: doc.filename, url: fileUrl },
      req,
      uploadConfig,
    })

    const mimetype = file.mimetype || doc.mimeType

    if (!mimetype) {
      throw new FileRetrievalError(req.t, `Unable to determine mimetype for file: ${doc.filename}`)
    }

    return {
      data: file.data,
      mimetype,
    }
  }

  throw new Error('Unable to retrieve file: missing filename or url')
}
