import sanitize from 'sanitize-filename'

import type { PayloadRequest } from '../types/index.js'

import { UploadFilenameError } from '../errors/UploadFilenameError.js'
import { docWithFilenameExists } from './docWithFilenameExists.js'
import { fileExists } from './fileExists.js'
import { isFilenameReservedByUploadSession } from './sessions/isFilenameReserved.js'
import { truncateFilename } from './truncateFilename.js'

/**
 * Increments a filename by appending or incrementing a numeric suffix.
 * @example
 * incrementName('file.jpg') // 'file-1.jpg'
 * incrementName('file-1.jpg') // 'file-2.jpg'
 * incrementName('file-99.jpg') // 'file-100.jpg'
 */
export const incrementName = (name: string): string => {
  const extensionSeparatorIndex = name.lastIndexOf('.')
  const hasExtension = extensionSeparatorIndex > 0 && extensionSeparatorIndex < name.length - 1
  const extension = hasExtension ? name.slice(extensionSeparatorIndex + 1) : undefined
  const baseFilename = sanitize(hasExtension ? name.slice(0, extensionSeparatorIndex) : name)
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
  return truncateFilename({
    filename: extension ? `${incrementedName}.${extension}` : incrementedName,
  })
}

type Args = {
  collectionSlug: string
  desiredFilename: string
  /** Ignores this document's own files, for writes that store a new version in its own folder. */
  excludeDocumentID?: number | string
  prefix?: string
  req: PayloadRequest
  /**
   * Filesystem path where uploads are stored. When omitted, only the database
   * is consulted for filename conflicts - useful for cloud-storage adapters
   * that have no local filesystem.
   */
  staticPath?: string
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
  prefix,
  req,
  staticPath,
}: Args): Promise<string> {
  let modifiedFilename = truncateFilename({ filename: desiredFilename })
  let attempts = 0

  while (
    (await docWithFilenameExists({
      collectionSlug,
      excludeDocumentID,
      filename: modifiedFilename,
      path: staticPath ?? '',
      prefix,
      req,
    })) ||
    (staticPath ? await fileExists(`${staticPath}/${modifiedFilename}`) : false) ||
    (await isFilenameReservedByUploadSession({ collectionSlug, filename: modifiedFilename, req }))
  ) {
    const nextFilename = incrementName(modifiedFilename)

    if (++attempts >= 1000 || nextFilename === modifiedFilename) {
      throw new UploadFilenameError({
        message: 'Unable to find an available upload filename',
        status: 409,
      })
    }

    modifiedFilename = nextFilename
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
  let filename = truncateFilename({ filename: desiredFilename })
  let attempts = 0

  while (true) {
    filename = await getSafeFileName({ ...args, desiredFilename: filename })
    if (canUseName(filename)) {
      return filename
    }
    const nextFilename = incrementName(filename)

    if (++attempts >= 1000 || nextFilename === filename) {
      throw new UploadFilenameError({
        message: 'Unable to find an available upload filename',
        status: 409,
      })
    }

    filename = nextFilename
  }
}
