import sanitize from 'sanitize-filename'

import type { PayloadRequest } from '../types/index.js'
import type { UploadSessionRetry } from './docWithFilenameExists.js'

import { docWithFilenameExists } from './docWithFilenameExists.js'
import { fileExists } from './fileExists.js'
import { tryReserveUploadFilename } from './fileVersioning/fileOperationManager.js'
import { UploadFilenameConflict } from './inFlightUploads.js'
import { isFilenameReservedByUploadSession } from './sessions/isFilenameReserved.js'

/**
 * Increments a filename by appending or incrementing a numeric suffix.
 * @example
 * incrementName('file.jpg') // 'file-1.jpg'
 * incrementName('file-1.jpg') // 'file-2.jpg'
 * incrementName('file-99.jpg') // 'file-100.jpg'
 */
export const incrementName = (name: string): string => {
  const extensionIndex = name.lastIndexOf('.')
  const extension = extensionIndex === -1 ? '' : name.slice(extensionIndex)
  const baseFilename = sanitize(name.substring(0, extensionIndex) || name)
  let incrementedName = baseFilename
  const regex = /(.*)-(\d+)$/
  const found = baseFilename.match(regex)
  if (found === null) {
    incrementedName += '-1'
  } else {
    const matchedName = found[1]
    const matchedNumber = found[2]
    // BigInt keeps suffixes above Number.MAX_SAFE_INTEGER moving, so the name always changes. The
    // regex always captures the number when it matches.
    const incremented = BigInt(matchedNumber!) + 1n
    incrementedName = `${matchedName}-${incremented}`
  }
  return `${incrementedName}${extension}`
}

type Args = {
  collectionSlug: string
  desiredFilename: string
  /** Ignores this document's own files, for writes that store a new version in its own folder. */
  excludeDocumentID?: number | string
  /** A variant of this same upload already holds the reservation for this name. */
  isNameAlreadyReserved?: (filename: string) => boolean
  prefix?: string
  req: PayloadRequest
  /** Reject a conflict when an existing provider object or a rename requires this exact name. */
  requireExactName?: boolean
  /** Hold the chosen logical route through the enclosing file operation. */
  reserve?: boolean
  sessionRetry?: UploadSessionRetry
  /**
   * Filesystem path where uploads are stored. When omitted, only the database
   * is consulted for filename conflicts - useful for cloud-storage adapters
   * that have no local filesystem.
   */
  staticPath?: string
  /** The verified receipt's own session may consume its reserved route. */
  uploadSessionID?: number | string
}

/**
 * Generates a safe, unique filename by checking for conflicts in the database,
 * names reserved by unfinished upload sessions, and (when a `staticPath` is
 * provided) the local filesystem. If a conflict
 * exists, it increments a numeric suffix until a unique name is found.
 *
 * @param args.collectionSlug - The slug of the upload collection
 * @param args.desiredFilename - The original filename to make safe
 * @param args.prefix - Optional prefix path for cloud storage adapters
 * @param args.req - The Payload request object
 * @param args.staticPath - The filesystem path where uploads are stored
 * @returns A unique filename that doesn't conflict with existing files
 *
 * @example
 * // If 'photo.jpg' already exists, returns 'photo-1.jpg'
 * const safeName = await getSafeFileName({
 *   collectionSlug: 'media',
 *   desiredFilename: 'photo.jpg',
 *   req,
 *   staticPath: '/uploads/media',
 * })
 */
export async function getSafeFileName({
  collectionSlug,
  desiredFilename,
  excludeDocumentID,
  isNameAlreadyReserved,
  prefix,
  req,
  requireExactName,
  reserve,
  sessionRetry,
  staticPath,
  uploadSessionID,
}: Args): Promise<string> {
  let modifiedFilename = desiredFilename

  const exists = (filename: string) =>
    docWithFilenameExists({
      collectionSlug,
      excludeDocumentID,
      filename,
      path: staticPath ?? '',
      prefix,
      req,
      sessionRetry,
    })
  while (
    (await exists(modifiedFilename)) ||
    (staticPath ? await fileExists(`${staticPath}/${modifiedFilename}`) : false) ||
    (await isFilenameReservedByUploadSession({
      collectionSlug,
      filename: modifiedFilename,
      req,
      uploadSessionID,
    })) ||
    (reserve &&
      !isNameAlreadyReserved?.(modifiedFilename) &&
      (!tryReserveUploadFilename({
        key: JSON.stringify([collectionSlug, prefix ?? '', modifiedFilename]),
        req,
      }) ||
        // A competing write may have committed and released its claim since our first lookup.
        (await exists(modifiedFilename))))
  ) {
    if (requireExactName) {
      throw new UploadFilenameConflict({ req })
    }
    modifiedFilename = incrementName(modifiedFilename)
  }

  return modifiedFilename
}

/**
 * Finds a name that `canUseName` accepts for this save, without looking in storage. Use it when
 * storage is not checked, so that the files of one save still get different names.
 */
export function getUnplannedFileName({
  canUseName,
  desiredFilename,
}: {
  canUseName: (filename: string) => boolean
  desiredFilename: string
}): string {
  let filename = desiredFilename

  while (!canUseName(filename)) {
    filename = incrementName(filename)
  }

  return filename
}

/** Finds a name that is free in storage and that `canUseName` accepts for this save. */
export async function getUnplannedSafeFileName({
  canUseName,
  desiredFilename,
  ...args
}: {
  canUseName: (filename: string) => boolean
} & Parameters<typeof getSafeFileName>[0]): Promise<string> {
  let filename = desiredFilename

  while (true) {
    filename = await getSafeFileName({ ...args, desiredFilename: filename })
    if (canUseName(filename)) {
      return filename
    }
    filename = incrementName(filename)
  }
}
