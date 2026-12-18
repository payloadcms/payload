import type { Stats } from 'fs'

import { fileTypeFromFile } from 'file-type'
import fsPromises from 'fs/promises'
import path from 'path'

import type { Collection, TypeWithID } from '../../collections/config/types.js'
import type { PayloadHandler } from '../../config/types.js'
import type { PayloadRequest } from '../../types/index.js'
import type { FileHandlerOperation } from '../types.js'

import { APIError } from '../../errors/APIError.js'
import { NotFound } from '../../errors/NotFound.js'
import { getRequestCollection } from '../../utilities/getRequestEntity.js'
import { headersWithCors } from '../../utilities/headersWithCors.js'
import { httpStatus } from '../../utilities/httpStatus.js'
import { checkFileAccess } from '../checkFileAccess.js'
import { streamFile } from '../fetchAPI-stream-file/index.js'
import { fileSelectionParams } from '../fileSelectionParams.js'
import { resolveHistoricalFile } from '../fileVersioning/resolveHistoricalFile.js'
import { getFileTypeFallback } from '../getFileTypeFallback.js'
import { getFileExtension, isXmlMimeType } from '../getFileTypeIdentity.js'
import { isOriginalFileRequest } from '../isOriginalFileRequest.js'
import { parseRangeHeader } from '../parseRangeHeader.js'
import { handleDynamicFileRequest } from '../transformers/handleDynamicFileRequest.js'
import { getRequestedFile, resolveUploadDocument } from '../transformers/resolveUploadDocument.js'
import { uploadContentSecurityPolicy } from '../uploadContentSecurityPolicy.js'

export const getFileHandler: PayloadHandler = async (req) => {
  const collection = getRequestCollection(req)

  const filename = req.routeParams?.filename as string
  const prefix = req.searchParams?.get(fileSelectionParams.prefix) ?? undefined
  const isOriginal = req.searchParams?.get(fileSelectionParams.original) === 'true'

  if (!collection.config.upload) {
    throw new APIError(
      `This collection is not an upload collection: ${collection.config.slug}`,
      httpStatus.BAD_REQUEST,
    )
  }

  const versionID = req.searchParams?.get(fileSelectionParams.version)

  if (collection.config.versions && versionID) {
    const { document, isBuiltAtRequest } = await resolveHistoricalFile({
      collection,
      filename,
      isOriginal,
      prefix,
      req,
      versionID,
    })

    if (isBuiltAtRequest) {
      return handleDynamicFileRequest({
        collection,
        filename,
        historicalDocument: document,
        isOriginal,
        prefix,
        req,
      })
    }

    return retrieveFileResponse({
      collection,
      doc: document,
      filename,
      isOriginal,
      prefix,
      req,
    })
  }

  if (collection.config.upload?.transformers?.length) {
    return handleDynamicFileRequest({ collection, filename, isOriginal, prefix, req })
  }

  const accessResult = await checkFileAccess({
    collection,
    filename,
    prefix,
    req,
  })

  if (accessResult instanceof Response) {
    return accessResult
  }

  // A size removed from the schema can no longer be matched by filename. A generated
  // request-time URL must never fall through to storage as an unrelated static file.
  if (req.searchParams?.has(fileSelectionParams.requestTimeVariant)) {
    throw new NotFound(req.t)
  }

  const { upload, versions } = collection.config
  // An explicit local original needs no lookup when there are no other file roles to check.
  // A plain filename can still refer to a saved crop that shares the original's name.
  if (!accessResult && !versions && !upload.handlers?.length && !upload.variants?.length) {
    if (
      !isOriginal &&
      (await req.payload.db.findOne({
        collection: collection.config.slug,
        req,
        select: { id: true },
        where: { and: [{ filename: { equals: filename } }, { _stored: { equals: false } }] },
      }))
    ) {
      throw new NotFound(req.t)
    }
    return retrieveFileResponse({ collection, filename, isOriginal, prefix, req })
  }

  // Reuse the authorized document for storage handlers so they can resolve the object's
  // prefix and key without looking the document up again.
  const current =
    accessResult ?? (await resolveUploadDocument({ collection, filename, prefix, req }))
  if (versions && !current) {
    throw new NotFound(req.t)
  }

  if (
    current &&
    !isOriginalFileRequest({ doc: current, filename, isOriginal }) &&
    getRequestedFile({ document: current, filename }).isBuiltAtRequest
  ) {
    throw new NotFound(req.t)
  }

  return retrieveFileResponse({ collection, doc: current, filename, isOriginal, prefix, req })
}

/**
 * Shared by the ordinary `read` endpoint and, via `operation: 'transform'`, by
 * `getSourceFileResponse` for internal source retrieval. `transform` ignores the
 * `Range` header and skips `modifyResponseHeaders`/CORS wrapping, since those are
 * applied once, later, to the transformer pipeline's final response.
 */
export async function retrieveFileResponse({
  collection,
  doc,
  filename,
  isOriginal,
  operation = 'read',
  prefix,
  req,
}: {
  collection: Collection
  doc?: TypeWithID
  filename: string
  isOriginal?: boolean
  operation?: FileHandlerOperation
  prefix?: string
  req: PayloadRequest
}): Promise<Response> {
  if (collection.config.upload && collection.config.upload.handlers?.length) {
    let customResponse: null | Response | void = null
    const headers = new Headers()

    for (const handler of collection.config.upload.handlers) {
      customResponse = await handler(req, {
        doc: doc!,
        headers,
        params: {
          collection: collection.config.slug,
          filename,
          isOriginal,
          operation,
          prefix,
        },
      })
      if (customResponse && customResponse instanceof Response) {
        break
      }
    }

    if (customResponse instanceof Response) {
      return customResponse
    }
  }

  // Local filesystem fallback — cloud storage handlers return a Response above
  // and have their own filename validation via sanitizeFilename.
  const fileDir = collection.config.upload?.staticDir || collection.config.slug
  const resolvedDir = path.resolve(fileDir)
  const filePath = path.resolve(resolvedDir, filename)

  if (!filePath.startsWith(resolvedDir + path.sep)) {
    throw new APIError('Invalid filename.', httpStatus.BAD_REQUEST)
  }

  let stats: Stats

  try {
    stats = await fsPromises.stat(filePath)
  } catch (err) {
    if ((err as { code?: string }).code === 'ENOENT') {
      req.payload.logger.error(
        `File ${filename} for collection ${collection.config.slug} is missing on the disk. Expected path: ${filePath}`,
      )

      // Omit going to the routeError handler by returning response instead of
      // throwing an error to cut down log noise. The response still matches what you get with APIError to not leak details to the user.
      return Response.json(
        {
          errors: [
            {
              message: 'Something went wrong.',
            },
          ],
        },
        {
          headers: headersWithCors({
            headers: new Headers(),
            req,
          }),
          status: 500,
        },
      )
    }

    throw err
  }

  const fileTypeResult = (await fileTypeFromFile(filePath)) || getFileTypeFallback(filePath)
  let mimeType = fileTypeResult.mime

  if (
    getFileExtension(filePath).toLowerCase() === 'svg' &&
    fileTypeResult.mime === 'application/xml'
  ) {
    mimeType = 'image/svg+xml'
  }

  const isTransformSource = operation === 'transform'

  // The client's Range header must never leak into an internal source retrieval —
  // a transformer needs the complete original bytes to decode.
  const rangeHeader = isTransformSource ? null : req.headers.get('range')
  const rangeResult = parseRangeHeader({
    fileSize: stats.size,
    rangeHeader,
  })

  if (rangeResult.type === 'invalid') {
    let headers = new Headers()
    headers.set('Content-Range', `bytes */${stats.size}`)
    headers = collection.config.upload?.modifyResponseHeaders
      ? collection.config.upload.modifyResponseHeaders({ headers }) || headers
      : headers

    return new Response(null, {
      headers: headersWithCors({
        headers,
        req,
      }),
      status: httpStatus.REQUESTED_RANGE_NOT_SATISFIABLE,
    })
  }

  let headers = new Headers()
  headers.set('Content-Type', mimeType)
  headers.set('Accept-Ranges', 'bytes')

  if (isXmlMimeType(mimeType)) {
    headers.set('Content-Security-Policy', uploadContentSecurityPolicy)
  }

  let data: ReadableStream
  let status: number
  const isPartial = rangeResult.type === 'partial'
  const range = rangeResult.range

  if (isPartial && range) {
    const contentLength = range.end - range.start + 1
    headers.set('Content-Length', String(contentLength))
    headers.set('Content-Range', `bytes ${range.start}-${range.end}/${stats.size}`)
    data = streamFile({ filePath, options: { end: range.end, start: range.start } })
    status = httpStatus.PARTIAL_CONTENT
  } else {
    headers.set('Content-Length', String(stats.size))
    data = streamFile({ filePath })
    status = httpStatus.OK
  }

  if (isTransformSource) {
    return new Response(data, { headers, status })
  }

  headers = collection.config.upload?.modifyResponseHeaders
    ? collection.config.upload.modifyResponseHeaders({ headers }) || headers
    : headers

  return new Response(data, {
    headers: headersWithCors({
      headers,
      req,
    }),
    status,
  })
}
