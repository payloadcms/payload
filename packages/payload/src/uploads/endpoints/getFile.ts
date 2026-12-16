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
import { parseRangeHeader } from '../parseRangeHeader.js'
import { handleDynamicFileRequest } from '../transformers/handleDynamicFileRequest.js'
import {
  findLocalizedFileOwner,
  resolveUploadDocument,
} from '../transformers/resolveUploadDocument.js'
import { uploadContentSecurityPolicy } from '../uploadContentSecurityPolicy.js'

export const getFileHandler: PayloadHandler = async (req) => {
  const collection = getRequestCollection(req)
  const response = await serveFile({ collection, req })
  if (!collection.config.upload?.localized) {
    return response
  }

  // One URL serves the file to authorized users across request locales. Recheck access on each request.
  const headers = new Headers(response.headers)
  headers.set('Cache-Control', 'private, no-store')
  return new Response(response.body, {
    headers,
    status: response.status,
    statusText: response.statusText,
  })
}

async function serveFile({
  collection,
  req,
}: {
  collection: Collection
  req: PayloadRequest
}): Promise<Response> {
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
    const {
      document,
      isBuiltAtRequest,
      req: historicalReq,
    } = await resolveHistoricalFile({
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
        req: historicalReq,
      })
    }

    return retrieveFileResponse({
      collection,
      doc: document,
      filename,
      isOriginal,
      prefix,
      req: historicalReq,
    })
  }

  const localized = collection.config.upload.localized
  const owner = localized
    ? await findLocalizedFileOwner({ collection, filename, prefix, req })
    : undefined
  req = owner?.req ?? req

  if (req.payload.config.upload.transformers.length > 0) {
    return handleDynamicFileRequest({
      collection,
      currentDocument: localized ? (owner?.document ?? null) : undefined,
      filename,
      isOriginal,
      prefix,
      req,
    })
  }

  const accessResult = (await checkFileAccess({
    collection,
    currentDocument: owner?.document,
    filename,
    prefix,
    req,
  }))!

  if (accessResult instanceof Response) {
    return accessResult
  }

  const current = localized
    ? owner?.document
    : collection.config.versions
      ? (accessResult ?? (await resolveUploadDocument({ collection, filename, prefix, req })))
      : undefined

  if ((localized || collection.config.versions) && !current) {
    throw new NotFound(req.t)
  }

  return retrieveFileResponse({
    collection,
    doc: accessResult ?? current,
    filename,
    isOriginal,
    prefix,
    req,
  })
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
