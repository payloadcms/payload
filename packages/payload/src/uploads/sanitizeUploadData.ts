import path from 'path'

import type { FlattenedField } from '../fields/config/types.js'

import { APIError } from '../errors/APIError.js'

type Operation = 'create' | 'update'

export type ExternalUploadSource = {
  filename: string
  url: string
}

type UploadDataOptions = {
  clearMissing?: boolean
  locale?: string
  localizedProperties?: Set<string>
}

const hasOwnProperty = (value: Record<string, unknown>, key: string): boolean =>
  Object.prototype.hasOwnProperty.call(value, key)

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

export const getExternalUploadSource = (data: unknown): ExternalUploadSource | undefined => {
  if (!isRecord(data) || typeof data.filename !== 'string' || typeof data.url !== 'string') {
    return undefined
  }

  return {
    filename: data.filename,
    url: data.url,
  }
}

// Resolves the server-owned upload destination for a document write. For provider uploads the
// prefix and key segment come from the verified upload reference; for server uploads (including
// staged uploads) the prefix falls back to the submitted document data and there is no key segment.
export const getUploadDestination = ({
  data,
  file,
}: {
  data: unknown
  file: { uploadReference?: unknown } | null | undefined
}): { objectKey?: string; prefix?: string } => {
  if (!file) {
    return {}
  }

  const submittedPrefix =
    isRecord(data) && typeof data.prefix === 'string' ? data.prefix : undefined
  const { uploadReference } = file

  // A staged upload only identifies server-owned temporary bytes, so its final destination still
  // comes from the accompanying document data, the same as a plain server upload.
  if (!isRecord(uploadReference) || 'uploadId' in uploadReference) {
    return { prefix: submittedPrefix }
  }

  return {
    objectKey:
      typeof uploadReference._objectKey === 'string' ? uploadReference._objectKey : undefined,
    prefix: typeof uploadReference.prefix === 'string' ? uploadReference.prefix : undefined,
  }
}

const getDocumentProperty = (
  document: Record<string, unknown>,
  property: string,
  { locale, localizedProperties }: UploadDataOptions,
): unknown => {
  const value = document[property]
  return locale && localizedProperties?.has(property) && isRecord(value) ? value[locale] : value
}

// Accepts flattened fields so localized identity fields declared inside presentational
// containers (row/collapsible/unnamed tabs) are still detected — those live at the document
// root data level but are nested in the config tree, so walking `fields` alone would miss them.
export const getLocalizedUploadProperties = (fields: FlattenedField[]): Set<string> => {
  const localizedProperties = new Set<string>()

  for (const field of fields) {
    if ('name' in field && (field as { localized?: boolean }).localized) {
      localizedProperties.add(field.name)
    }
  }

  return localizedProperties
}

// The submitted filename is stripped by sanitizeUploadData regardless, so this only exists to
// reject path-traversal attempts loudly (400) instead of silently dropping them. Non-string
// values are ignored here because they are removed by the caller anyway.
const validateFilename = (filename: unknown): void => {
  if (typeof filename !== 'string') {
    return
  }

  const pathSegments = filename.replace(/\\/g, '/').split('/')

  if (
    path.posix.isAbsolute(filename) ||
    path.win32.isAbsolute(filename) ||
    pathSegments.includes('..')
  ) {
    throw new APIError('Invalid filename.', 400)
  }
}

/**
 * Removes `_metadata` from incoming data. Core writes it only through `writeFileMetadata`, so it
 * is dropped on every path, also with `overrideAccess`, which skips field access. A client that
 * sends a whole document back keeps the stored value, because a missing field is not changed.
 */
export const removeFileMetadataInput = <T>(data: T): T => {
  if (!isRecord(data) || !hasOwnProperty(data, '_metadata')) {
    return data
  }

  const { _metadata: _ignored, ...rest } = data

  // TypeScript cannot see that `rest` keeps the shape of `T` once the key is removed.
  return rest as T
}

export const sanitizeUploadData = <T>(data: T, operation: Operation): T => {
  if (!isRecord(data)) {
    return data
  }

  validateFilename(data.filename)

  if (isRecord(data.variants)) {
    for (const sizeData of Object.values(data.variants)) {
      if (isRecord(sizeData)) {
        validateFilename(sizeData.filename)
      }
    }
  }

  const sanitizedData: Record<string, unknown> = { ...data }
  delete sanitizedData.filename
  delete sanitizedData.variants
  delete sanitizedData.url
  // Server-owned; never accepted from the caller.
  delete sanitizedData._objectKey
  delete sanitizedData._stored
  delete sanitizedData.original

  // On update, `prefix` is restored from the stored document (file identity); kept on create.
  if (operation === 'update') {
    delete sanitizedData.prefix
  }

  return sanitizedData as T
}

// Restores only the identity fields that select/serve a stored object (`filename`, `prefix`,
// `url`, `variants`). Other generated-but-derived fields (`thumbnailURL`, `filesize`, `height`,
// `width`, `mimeType`, `focalX`/`focalY`) are intentionally left as submitted: `focalX`/`focalY`
// are user-editable crop input, and the rest are regenerated by generateFileData when a file is
// written. Compare with restoreUploadDataFromDocument (version restore), which re-binds the full
// tuple below.
export const mergeUploadDataWithDocument = <T>(
  data: T,
  document: unknown,
  options: UploadDataOptions = {},
): T => {
  if (!isRecord(data) || !isRecord(document)) {
    return data
  }

  const mergedData: Record<string, unknown> = { ...data }

  for (const property of ['_objectKey', 'filename', 'original', 'prefix', 'url']) {
    if (!hasOwnProperty(data, property) && hasOwnProperty(document, property)) {
      mergedData[property] = getDocumentProperty(document, property, options)
    }
  }

  const documentSizes = getDocumentProperty(document, 'variants', options)
  if (!hasOwnProperty(data, 'variants') && hasOwnProperty(document, 'variants')) {
    mergedData.variants = documentSizes
  } else if (isRecord(data.variants) && isRecord(documentSizes)) {
    const mergedSizes: Record<string, unknown> = { ...documentSizes }

    for (const [sizeName, sizeData] of Object.entries(data.variants)) {
      const documentSize = documentSizes[sizeName]

      mergedSizes[sizeName] =
        isRecord(sizeData) && isRecord(documentSize) ? { ...documentSize, ...sizeData } : sizeData
    }

    mergedData.variants = mergedSizes
  }

  return mergedData as T
}

const uploadDerivedProperties = [
  '_transforms',
  '_objectKey',
  '_stored',
  'filename',
  'filesize',
  'focalX',
  'focalY',
  'height',
  'mimeType',
  'original',
  'prefix',
  'variants',
  'thumbnailURL',
  'url',
  'width',
] as const

export const restoreUploadDataFromDocument = <T>(
  data: T,
  document: unknown,
  options: UploadDataOptions = {},
): T => {
  if (!isRecord(data) || !isRecord(document)) {
    return data
  }

  const restoredData: Record<string, unknown> = { ...data }
  for (const property of uploadDerivedProperties) {
    if (hasOwnProperty(document, property)) {
      restoredData[property] = getDocumentProperty(document, property, options)
    } else if (options.clearMissing) {
      restoredData[property] = null
    } else {
      delete restoredData[property]
    }
  }

  return restoredData as T
}
