import { dequal } from 'dequal/lite'

import { getFilePreviewSrc } from '../../../elements/Upload/getFilePreviewSrc.js'

export type VersionFile = {
  filename: string
  filesize: null | number
  height?: number
  mimeType: string
  /** The image to show. Each version's URLs include `?version=<id>`, so this is that version's file. */
  previewSrc: null | string
  url: string
  width?: number
}

export type FileComparison = {
  fileFrom: null | VersionFile
  fileTo: null | VersionFile
  hasChanged: boolean
}

/** A version's document data. Versions are typed as `object`, so fields are read with type checks. */
type VersionData = object | undefined

/**
 * Reads the file of each version for the top of the version comparison.
 * Returns null when there is nothing to show: neither version has a file, or the file did not
 * change and only modified fields are shown.
 */
export function getFileComparison({
  modifiedOnly,
  versionFromData,
  versionToData,
}: {
  modifiedOnly: boolean
  versionFromData: VersionData
  versionToData: VersionData
}): FileComparison | null {
  const fileFrom = getVersionFile({ versionData: versionFromData })
  const fileTo = getVersionFile({ versionData: versionToData })

  if (!fileFrom && !fileTo) {
    return null
  }

  const hasChanged = !isSameFile({ versionFromData, versionToData })

  if (modifiedOnly && !hasChanged) {
    return null
  }

  return { fileFrom, fileTo, hasChanged }
}

function getVersionFile({ versionData }: { versionData: VersionData }): null | VersionFile {
  const data = (versionData ?? {}) as Record<string, unknown>

  if (typeof data.filename !== 'string' || !data.filename) {
    return null
  }

  return {
    filename: data.filename,
    filesize: typeof data.filesize === 'number' ? data.filesize : null,
    height: typeof data.height === 'number' ? data.height : undefined,
    mimeType: typeof data.mimeType === 'string' ? data.mimeType : '',
    previewSrc: getFilePreviewSrc({ data }),
    url: typeof data.url === 'string' ? data.url : '',
    width: typeof data.width === 'number' ? data.width : undefined,
  }
}

/**
 * The stored fields that identify a version's file. URLs are not included: each version's URLs
 * include its own version ID, so they differ even when the file is the same.
 * - `_objectKey`: with managed cloud storage, a new file can keep its filename and get only a
 *   new object key.
 * - `_transforms`: with request-time processing, a moved crop changes only the saved transforms.
 */
const storedFileFields = [
  'filename',
  'filesize',
  'mimeType',
  'width',
  'height',
  '_objectKey',
  '_transforms',
] as const

/**
 * A missing value and `null` mean the same, so versions saved before a field existed still match.
 * A version without a file has no `filename`, so it never matches a version that has one.
 */
function isSameFile({
  versionFromData,
  versionToData,
}: {
  versionFromData: VersionData
  versionToData: VersionData
}): boolean {
  const dataFrom = (versionFromData ?? {}) as Record<string, unknown>
  const dataTo = (versionToData ?? {}) as Record<string, unknown>

  return (
    storedFileFields.every((field) => dequal(dataFrom[field] ?? null, dataTo[field] ?? null)) &&
    dequal(getStoredOriginal({ data: dataFrom }), getStoredOriginal({ data: dataTo }))
  )
}

/**
 * The saved original without its URL, which includes the version ID. With request-time processing,
 * the top-level `_objectKey` is always null and the original holds the file's identity, so a new
 * file with the same name and size differs only here. Missing and `null` values are left out, like
 * in `isSameFile`.
 */
function getStoredOriginal({ data }: { data: Record<string, unknown> }): null | object {
  if (!data.original || typeof data.original !== 'object') {
    return null
  }

  return Object.fromEntries(
    Object.entries(data.original).filter(([key, value]) => key !== 'url' && value != null),
  )
}
