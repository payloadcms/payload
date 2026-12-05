import type { BlobDownloadResponseParsed, ContainerClient } from '@azure/storage-blob'
import type { CollectionConfig, PayloadRequest, TypeWithID } from 'payload'
import type { Readable } from 'stream'

import { RestError } from '@azure/storage-blob'
import { getStorageFilePath } from '@payloadcms/plugin-cloud-storage/utilities'
import {
  getRangeRequestInfo,
  isXmlMimeType,
  UPLOAD_CONTENT_SECURITY_POLICY,
} from 'payload/internal'

interface GetFileArgs {
  client: ContainerClient
  clientUploadContext?: unknown
  collection: CollectionConfig
  collectionPrefix?: string
  doc?: TypeWithID
  filename: string
  incomingHeaders?: Headers
  req: PayloadRequest
  useCompositePrefixes?: boolean
}

const isNodeReadableStream = (
  body: BlobDownloadResponseParsed['readableStreamBody'],
): body is Readable => {
  return (
    typeof body === 'object' &&
    body !== null &&
    'pipe' in body &&
    typeof body.pipe === 'function' &&
    'destroy' in body &&
    typeof body.destroy === 'function'
  )
}

const abortRequestAndDestroyStream = ({
  abortController,
  blob,
}: {
  abortController: AbortController
  blob?: BlobDownloadResponseParsed
}) => {
  try {
    abortController.abort()
  } catch {
    /* noop */
  }
  if (blob?.readableStreamBody && isNodeReadableStream(blob.readableStreamBody)) {
    blob.readableStreamBody.destroy()
  }
}

export async function getFile({
  client,
  clientUploadContext,
  collection,
  collectionPrefix = '',
  doc,
  filename,
  incomingHeaders,
  req,
  useCompositePrefixes = false,
}: GetFileArgs): Promise<Response> {
  let blob: BlobDownloadResponseParsed | undefined = undefined
  let streamed = false

  const abortController = new AbortController()
  if (req.signal) {
    req.signal.addEventListener('abort', () => {
      abortRequestAndDestroyStream({ abortController, blob })
    })
  }

  try {
    const filePath = await getStorageFilePath({
      clientUploadContext,
      collection,
      collectionPrefix,
      doc,
      filename,
      req,
      useCompositePrefixes,
    })

    const blockBlobClient = client.getBlockBlobClient(filePath)

    // Get file size for range validation
    const properties = await blockBlobClient.getProperties()
    const fileSize = properties.contentLength

    if (!fileSize) {
      return new Response('Internal Server Error', { status: 500 })
    }

    // Handle range request
    const rangeHeader = req.headers.get('range')
    const rangeResult = getRangeRequestInfo({ fileSize, rangeHeader })

    if (rangeResult.type === 'invalid') {
      return new Response(null, {
        headers: new Headers(rangeResult.headers),
        status: rangeResult.status,
      })
    }

    let headers = new Headers(incomingHeaders)

    // Add range-related headers from the result
    for (const [key, value] of Object.entries(rangeResult.headers)) {
      headers.append(key, value)
    }

    // Add Azure-specific headers
    headers.append('Content-Type', String(properties.contentType))
    if (properties.etag) {
      headers.append('ETag', String(properties.etag))
    }

    // Add Content-Security-Policy header for XML-family files
    if (isXmlMimeType(properties.contentType)) {
      headers.append('Content-Security-Policy', UPLOAD_CONTENT_SECURITY_POLICY)
    }

    const etagFromHeaders = req.headers.get('etag') || req.headers.get('if-none-match')

    if (
      collection.upload &&
      typeof collection.upload === 'object' &&
      typeof collection.upload.modifyResponseHeaders === 'function'
    ) {
      headers = collection.upload.modifyResponseHeaders({ headers }) || headers
    }

    if (etagFromHeaders && etagFromHeaders === properties.etag) {
      return new Response(null, {
        headers,
        status: 304,
      })
    }

    // Download with range if partial
    blob =
      rangeResult.type === 'partial'
        ? await blockBlobClient.download(
            rangeResult.rangeStart,
            rangeResult.rangeEnd - rangeResult.rangeStart + 1,
            { abortSignal: abortController.signal },
          )
        : await blockBlobClient.download(0, undefined, { abortSignal: abortController.signal })

    // Listen before any early return: the finally block aborts the download, and the SDK then
    // destroys the body stream with an AbortError that would otherwise crash the process.
    blob.readableStreamBody?.on('error', (err: Error) => {
      req.payload.logger.error({
        err,
        msg: 'Error while streaming Azure blob (aborting)',
      })
      abortRequestAndDestroyStream({ abortController, blob })
    })

    if (!blob.readableStreamBody || !isNodeReadableStream(blob.readableStreamBody)) {
      return new Response('Internal Server Error', { status: 500 })
    }

    const stream = blob.readableStreamBody

    streamed = true
    return new Response(stream, { headers, status: rangeResult.status })
  } catch (err: unknown) {
    if (err instanceof RestError && err.statusCode === 404) {
      return new Response(null, { status: 404, statusText: 'Not Found' })
    }
    req.payload.logger.error(err)
    return new Response('Internal Server Error', { status: 500 })
  } finally {
    if (!streamed) {
      abortRequestAndDestroyStream({ abortController, blob })
    }
  }
}
