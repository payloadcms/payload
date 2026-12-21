import type * as AWS from '@aws-sdk/client-s3'
import type { CollectionConfig, FileHandlerOperation, PayloadRequest, TypeWithID } from 'payload'
import type { Readable } from 'stream'

import { GetObjectCommand } from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'
import {
  buildStoragePathData,
  getFilePrefix as getDocPrefix,
} from '@payloadcms/plugin-cloud-storage/utilities'
import { APIError } from 'payload'
import { getRangeRequestInfo, isXmlMimeType, uploadContentSecurityPolicy } from 'payload/internal'

export type SignedDownloadsConfig =
  | {
      /** @default 7200 */
      expiresIn?: number
      shouldUseSignedURL?(args: {
        collection: CollectionConfig
        filename: string
        req: PayloadRequest
      }): boolean | Promise<boolean>
    }
  | boolean

interface GetFileArgs {
  bucket: string
  client: AWS.S3
  collection: CollectionConfig
  collectionPrefix?: string
  doc?: TypeWithID
  filename: string
  incomingHeaders?: Headers
  isOriginal?: boolean
  operation?: FileHandlerOperation
  req: PayloadRequest
  signedDownloads: SignedDownloadsConfig
  uploadReference?: unknown
  useCompositePrefixes?: boolean
}

const isNodeReadableStream = (body: AWS.GetObjectOutput['Body']): body is Readable => {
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
  object,
}: {
  abortController: AbortController
  object?: AWS.GetObjectOutput
}) => {
  try {
    abortController.abort()
  } catch {
    /* noop */
  }
  if (object?.Body && isNodeReadableStream(object.Body)) {
    object.Body.destroy()
  }
}

export async function getFile({
  bucket,
  client,
  collection,
  collectionPrefix = '',
  doc,
  filename,
  incomingHeaders,
  isOriginal,
  operation = 'read',
  req,
  signedDownloads,
  uploadReference,
  useCompositePrefixes = false,
}: GetFileArgs): Promise<Response> {
  const isTransformSource = operation === 'transform'
  let object: AWS.GetObjectOutput | undefined = undefined
  let streamed = false

  const abortController = new AbortController()
  if (req.signal) {
    req.signal.addEventListener('abort', () => {
      abortRequestAndDestroyStream({ abortController, object })
    })
  }

  try {
    const docPrefix = await getDocPrefix({
      collection,
      collectionPrefix,
      doc,
      filename,
      isOriginal,
      req,
      uploadReference,
      useCompositePrefixes,
    })

    const { storageFilePath } = buildStoragePathData({
      collectionPrefix,
      docPrefix,
      filename,
      useCompositePrefixes,
    })

    if (signedDownloads && !uploadReference && !isTransformSource) {
      let useSignedURL = true
      if (
        typeof signedDownloads === 'object' &&
        typeof signedDownloads.shouldUseSignedURL === 'function'
      ) {
        useSignedURL = await signedDownloads.shouldUseSignedURL({ collection, filename, req })
      }

      if (useSignedURL) {
        const command = new GetObjectCommand({ Bucket: bucket, Key: storageFilePath })
        const signedUrl = await getSignedUrl(
          client,
          command,
          typeof signedDownloads === 'object' ? signedDownloads : { expiresIn: 7200 },
        )
        return Response.redirect(signedUrl, 302)
      }
    }

    const headObject = await client.headObject({
      Bucket: bucket,
      Key: storageFilePath,
    })
    const fileSize = headObject.ContentLength

    if (!fileSize) {
      return new Response('Internal Server Error', { status: 500 })
    }

    const rangeHeader = isTransformSource ? null : req.headers.get('range')
    const rangeResult = getRangeRequestInfo({ fileSize, rangeHeader })

    if (rangeResult.type === 'invalid') {
      return new Response(null, {
        headers: new Headers(rangeResult.headers),
        status: rangeResult.status,
      })
    }

    const rangeForS3 =
      rangeResult.type === 'partial'
        ? `bytes=${rangeResult.rangeStart}-${rangeResult.rangeEnd}`
        : undefined

    let headers = new Headers(incomingHeaders)

    for (const [headerKey, value] of Object.entries(rangeResult.headers)) {
      headers.append(headerKey, value)
    }

    headers.append('Content-Type', String(headObject.ContentType))
    if (headObject.ETag) {
      headers.append('ETag', headObject.ETag)
    }

    // Apply a restrictive policy to XML-family responses served through Payload.
    if (isXmlMimeType(headObject.ContentType)) {
      headers.append('Content-Security-Policy', uploadContentSecurityPolicy)
    }

    const etagFromHeaders = req.headers.get('etag') || req.headers.get('if-none-match')
    const objectEtag = headObject.ETag

    if (
      !isTransformSource &&
      collection.upload &&
      typeof collection.upload === 'object' &&
      typeof collection.upload.modifyResponseHeaders === 'function'
    ) {
      headers = collection.upload.modifyResponseHeaders({ headers }) || headers
    }

    if (!isTransformSource && etagFromHeaders && etagFromHeaders === objectEtag) {
      return new Response(null, {
        headers,
        status: 304,
      })
    }

    object = await client.getObject(
      {
        Bucket: bucket,
        Key: storageFilePath,
        Range: rangeForS3,
      },
      { abortSignal: abortController.signal },
    )

    if (!object.Body) {
      return new Response(null, { status: 404, statusText: 'Not Found' })
    }

    if (!isNodeReadableStream(object.Body)) {
      req.payload.logger.error({
        key: storageFilePath,
        msg: 'S3 object body is not a readable stream',
      })
      return new Response('Internal Server Error', { status: 500 })
    }

    const stream = object.Body
    stream.on('error', (err: Error) => {
      req.payload.logger.error({
        err,
        key: storageFilePath,
        msg: 'Error while streaming S3 object (aborting)',
      })
      abortRequestAndDestroyStream({ abortController, object })
    })

    streamed = true
    return new Response(stream, { headers, status: rangeResult.status })
  } catch (err) {
    // Client errors (e.g. invalid filename) keep their status via the endpoint error handler
    if (err instanceof APIError && err.status < 500) {
      throw err
    }
    if (
      err &&
      typeof err === 'object' &&
      (('name' in err && (err.name === 'NoSuchKey' || err.name === 'NotFound')) ||
        ('httpStatusCode' in err && err.httpStatusCode === 404))
    ) {
      return new Response(null, { status: 404, statusText: 'Not Found' })
    }
    req.payload.logger.error(err)
    return new Response('Internal Server Error', { status: 500 })
  } finally {
    if (!streamed) {
      abortRequestAndDestroyStream({ abortController, object })
    }
  }
}
