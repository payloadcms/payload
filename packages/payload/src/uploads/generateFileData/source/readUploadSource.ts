import type { SanitizedCollectionConfig, TypeWithID } from '../../../collections/config/types.js'
import type { PayloadRequest } from '../../../types/index.js'
import type { Dimensions } from '../../transformState/transformStateInput.js'
import type { UploadSource } from './selectUploadSource.js'

import { FileRetrievalError, Forbidden } from '../../../errors/index.js'
import { downloadFileToBuffer, resolveExternalFileURL } from '../../downloadFileToBuffer.js'
import { getFileByPath } from '../../getFileByPath.js'
import { HEADER_PROBE_BYTE_LENGTH } from '../../getFileContentRequirement.js'
import { getImageSize } from '../../getImageSize.js'
import { canCarryOrientation, probeImageSizeFromPath } from '../../probeImageSize.js'
import { readBoundedPrefix } from '../../readBoundedPrefix.js'
import { validateUploadURL } from '../../validateUploadURL.js'
import { getStoredOriginal } from './selectUploadSource.js'

/**
 * Reads the bytes of a source that did not arrive with the operation: a stored local file, a
 * stored original in managed cloud storage, or a remote URL. Checks the path and the URL policy
 * before anything is read.
 */
export async function readUploadSource({
  collection,
  currentFilename,
  maxBytes,
  originalDoc,
  req,
  source,
  storedMimeType,
}: {
  collection: SanitizedCollectionConfig
  /** The main file's name. A file read from the retained original keeps it. */
  currentFilename?: string
  /**
   * Reads at most this many bytes of a file in storage or at a URL, to measure it. The returned
   * file is then not a full copy. A local file is always read in full.
   */
  maxBytes?: number
  originalDoc: unknown
  req: PayloadRequest
  source: Exclude<UploadSource, { type: 'newUpload' } | { type: 'none' }>
  /** The saved MIME type, used when the read file's type cannot be detected. */
  storedMimeType?: string
}): Promise<{
  file?: NonNullable<PayloadRequest['file']>
  /** Set when a file was read. True when the read file replaces the stored one. */
  shouldOverwriteExistingFiles?: boolean
}> {
  const storedOriginal = getStoredOriginal({ source })
  const externalUploadSource = source.type === 'externalURL' ? source.fileData : undefined
  const fileData =
    source.type === 'documentFile' || source.type === 'externalURL'
      ? source.fileData
      : source.original
  const { filename, url } = fileData

  if (filename && hasPathTraversal({ filename })) {
    throw new Forbidden(req.t)
  }

  const localFilePath = getLocalFilePath({ collection, req, source })

  // A caller-supplied URL must pass the same `pasteURL` policy as the paste-url endpoint.
  // Checked outside the try below so policy errors reach the caller as 400s.
  if (externalUploadSource) {
    validateUploadURL({
      requireAllowList: false,
      uploadConfig: collection.upload,
      url: resolveExternalFileURL({ req, url: externalUploadSource.url }).url.href,
    })
  }

  let file: NonNullable<PayloadRequest['file']> | undefined
  let shouldOverwriteExistingFiles: boolean | undefined

  try {
    if (localFilePath) {
      file = await getFileByPath(localFilePath)
      shouldOverwriteExistingFiles = true
    } else if (filename && storedOriginal && collection.upload.fileOperations) {
      const { retrieveFileResponse } = await import('../../endpoints/getFile.js')
      const response = await retrieveFileResponse({
        collection: { config: collection },
        doc: originalDoc as TypeWithID,
        filename,
        isOriginal: true,
        operation: 'transform',
        req,
      })

      if (!response.ok) {
        throw new Error(`Unable to read retained original ${filename}`)
      }

      const buffer =
        maxBytes === undefined
          ? Buffer.from(await response.arrayBuffer())
          : await readBoundedPrefix({ maxBytes, response })
      file = {
        name: filename,
        data: buffer,
        mimetype: storedOriginal.mimeType,
        size: buffer.length,
      }
      shouldOverwriteExistingFiles = true
    } else if (filename && url) {
      // File is remote
      file = await downloadFileToBuffer({
        data: fileData,
        maxBytes,
        req,
        uploadConfig: collection.upload,
      })
      shouldOverwriteExistingFiles = !externalUploadSource
    }
  } catch (err: unknown) {
    throw new FileRetrievalError(req.t, err instanceof Error ? err.message : undefined)
  }

  // A stored file whose type cannot be detected from its bytes or extension keeps the type
  // saved on the document.
  if (file && !file.mimetype && storedMimeType) {
    file = { ...file, mimetype: storedMimeType }
  }

  if (file && source.type === 'retainedOriginal' && currentFilename) {
    file = { ...file, name: currentFilename }
  }

  return { file, shouldOverwriteExistingFiles }
}

const hasPathTraversal = ({ filename }: { filename: string }): boolean =>
  filename.includes('../') || filename.includes('..\\')

/**
 * The path of a source stored in the collection's `staticDir`, or `undefined` when it is read from
 * storage or a URL.
 */
function getLocalFilePath({
  collection,
  req,
  source,
}: {
  collection: SanitizedCollectionConfig
  req: PayloadRequest
  source: Parameters<typeof readUploadSource>[0]['source']
}): string | undefined {
  if (source.type === 'externalURL' || collection.upload.disableLocalStorage) {
    return undefined
  }

  const { filename, url } = source.type === 'documentFile' ? source.fileData : source.original
  const { serverURL } = req.payload.config
  const isLocalFile = Boolean((serverURL && url?.startsWith(serverURL)) || url?.startsWith('/'))

  return isLocalFile ? `${collection.upload.staticDir}/${filename}` : undefined
}

/**
 * The stored file's size as it is shown, measured from the start of its bytes rather than the
 * saved fields. A local file is measured from its path, which reads only its header (a TIFF is
 * read in full); a file in storage or at a URL is cut off after `HEADER_PROBE_BYTE_LENGTH` bytes.
 * `undefined` for a type without an orientation, whose saved size is already right, and when the
 * file cannot be read or measured. When the cut-off bytes end before a TIFF's IFD or a HEIF's
 * `meta` box, the orientation is not found and the stored size is returned unturned.
 */
export async function readUploadSourceSize(
  args: Omit<Parameters<typeof readUploadSource>[0], 'maxBytes'>,
): Promise<Dimensions | undefined> {
  const { filename } =
    args.source.type === 'documentFile' || args.source.type === 'externalURL'
      ? args.source.fileData
      : args.source.original

  if (
    !canCarryOrientation({ mimeType: args.storedMimeType }) ||
    !filename ||
    hasPathTraversal({ filename })
  ) {
    return undefined
  }

  try {
    const localFilePath = getLocalFilePath(args)

    if (localFilePath) {
      return await probeImageSizeFromPath(localFilePath)
    }

    const { file } = await readUploadSource({ ...args, maxBytes: HEADER_PROBE_BYTE_LENGTH })
    return file ? await getImageSize({ file }) : undefined
  } catch (err) {
    // The crop then falls back to the saved size, so a failed read is logged and not thrown.
    args.req.payload.logger.warn({
      err,
      msg: `Could not measure the stored original of ${filename}; using its saved size.`,
    })
    return undefined
  }
}
