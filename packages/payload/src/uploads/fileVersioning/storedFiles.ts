import type { CollectionConfig, SanitizedCollectionConfig } from '../../collections/config/types.js'
import type { Config } from '../../config/types.js'
import type { PayloadRequest } from '../../types/index.js'
import type { OriginalFileData } from '../types.js'
import type {
  StoredFile,
  StoredFileIdentity,
  StoredFileList,
  StoredFileRole,
  UploadFileEntry,
  UploadFileObject,
} from './types.js'

import { generateFilePathOrURL } from '../generateFilePathOrURL.js'
import { shouldRequestOriginal } from '../isOriginalFileRequest.js'
import { isRequestTimeFile } from '../isRequestTimeFile.js'
import { getExactFileDocument, getFileLocales, setFileLocale } from '../localizedFile.js'
import { normalizeStorageKey } from './naming.js'

type UploadFileEntriesArgs = {
  collection: SanitizedCollectionConfig
  doc: Record<string, unknown>
  req: PayloadRequest
  /** Read only these roles, so a damaged entry for another role does not throw. */
  roles?: StoredFileRole[]
  /** Treat local entries as Payload-managed without checking their URL, for a next state Payload built. */
  trustGenerated?: boolean
}

/** Project a scalar file update back onto the raw document before comparing storage ownership. */
export const getNextFileDocument = ({
  collection,
  current,
  data,
  req,
}: {
  collection: SanitizedCollectionConfig
  current: Record<string, unknown>
  data: Record<string, unknown>
  req: PayloadRequest
}) => {
  if (collection.upload.localized && req.locale && req.locale !== 'all') {
    const locale = req.locale
    return setFileLocale({
      collection,
      doc: current,
      file: { ...getExactFileDocument({ collection, doc: current, locale }), ...data },
      locale,
    })
  }
  return { ...current, ...data }
}

export const getStoredFileIdentity = ({ key }: StoredFileIdentity): string =>
  normalizeStorageKey({ key })

/**
 * Lists the saved objects of the main file, the original and each size, in that order. Values
 * that are not objects are left out. Each value is the document's own object, not a copy.
 */
export const getUploadFileObjects = ({
  doc,
}: {
  doc: Record<string, unknown>
}): UploadFileObject[] => {
  const variants = isEntryObject(doc.variants) ? Object.entries(doc.variants) : []
  const values: { role: StoredFileRole; value: unknown }[] = [
    { role: { type: 'default' }, value: doc },
    { role: { type: 'original' }, value: doc.original },
    ...variants.map(([sizeKey, value]) => ({
      role: { type: 'size', sizeKey } as const,
      value,
    })),
  ]

  return values.filter((entry): entry is UploadFileObject => isEntryObject(entry.value))
}

/** The document's own object for one role, so a caller can change that entry. */
export const getUploadFileObject = ({
  doc,
  role,
}: {
  doc: Record<string, unknown>
  role: StoredFileRole
}): Record<string, unknown> | undefined =>
  getUploadFileObjects({ doc }).find((entry) => isSameFileRole({ first: entry.role, second: role }))
    ?.value

export const isSameFileRole = ({
  first,
  second,
}: {
  first: StoredFileRole
  second: StoredFileRole
}): boolean =>
  first.type === second.type &&
  (first.type !== 'size' || (second.type === 'size' && first.sizeKey === second.sizeKey))

/** Older uploads without an original have not been identified as Payload-managed. */
export const isManagedUpload = ({ doc }: { doc: Record<string, unknown> }): boolean =>
  isEntryObject(doc.original) && typeof doc.original.filename === 'string'

/**
 * Lists the main file, the original and each size of a saved upload, one entry per role. Each
 * entry says whether Payload stores it, builds it on request, or does not manage it. Run
 * `withLegacyUploadFileData` or `withLegacyCloudUploadFileData` first for older documents.
 */
export const getUploadFileEntries = ({
  collection,
  doc,
  req,
  roles,
  trustGenerated = false,
}: UploadFileEntriesArgs): UploadFileEntry[] => {
  if (collection.upload.localized && isEntryObject(doc.filename)) {
    return getFileLocales({ collection, doc }).flatMap((locale) =>
      getUploadFileEntries({
        collection,
        doc: getExactFileDocument({ collection, doc, locale }),
        req,
        roles,
        trustGenerated,
      }).map((entry) => ({ ...entry, role: { ...entry.role, locale } })),
    )
  }

  const isManaged = isManagedUpload({ doc })
  const objects = getUploadFileObjects({ doc }).filter(
    ({ role }) => !roles || roles.some((wanted) => isSameFileRole({ first: wanted, second: role })),
  )

  return objects.flatMap(({ role, value }): UploadFileEntry[] => {
    if (typeof value.filename !== 'string') {
      return []
    }

    const filename = value.filename

    // A `_stored: false` entry is built when it is requested, so it has no object to copy or delete.
    // An original is never built on request, so Payload does not manage one with that marker.
    if (isRequestTimeFile({ entry: value })) {
      return [{ role, status: role.type === 'original' ? 'unmanaged' : 'requestTime' }]
    }

    if (
      !isManaged ||
      (!collection.upload.fileOperations &&
        !trustGenerated &&
        !hasPayloadFileURL({ collection, doc, entry: value, filename, req, role }))
    ) {
      return [{ role, status: 'unmanaged' }]
    }

    validateRole({ role })

    return [
      {
        key: resolveStorageKey({ collection, entry: value, filename }),
        role,
        status: 'stored',
      },
    ]
  })
}

/** Lists the stored objects of a saved upload. An object shared by several roles is listed once. */
export const collectStoredFiles = (args: UploadFileEntriesArgs): StoredFileList => {
  const files: StoredFileList = []
  const fileByIdentity = new Map<string, StoredFile>()

  for (const entry of getUploadFileEntries(args)) {
    if (entry.status !== 'stored') {
      continue
    }

    const identity = getStoredFileIdentity({ key: entry.key })
    const file = fileByIdentity.get(identity)

    if (file) {
      file.roles.push(entry.role)
    } else {
      const newFile = { key: entry.key, roles: [entry.role] }
      fileByIdentity.set(identity, newFile)
      files.push(newFile)
    }
  }

  return files
}

/** Whether the original is stored, so a request-time file can be built from it. */
export const hasStoredOriginal = ({ entries }: { entries: UploadFileEntry[] }): boolean =>
  entries.some(({ role, status }) => status === 'stored' && role.type === 'original')

export const withLegacyUploadFileData = ({
  collection,
  config,
  doc,
}: {
  collection: CollectionConfig
  config: Pick<Config, 'routes' | 'serverURL'>
  doc: Record<string, unknown>
}): Record<string, unknown> => {
  const upload = typeof collection.upload === 'object' ? collection.upload : {}
  const filename = doc.filename
  const url = doc.url
  const filesize = doc.filesize
  const mimeType = doc.mimeType

  const hasOriginalData =
    doc.original &&
    typeof doc.original === 'object' &&
    !Array.isArray(doc.original) &&
    Object.values(doc.original).some((value) => value !== null && value !== undefined)

  if (hasOriginalData) {
    return doc
  }

  if (
    typeof filename !== 'string' ||
    typeof url !== 'string' ||
    typeof filesize !== 'number' ||
    typeof mimeType !== 'string' ||
    upload.disableLocalStorage ||
    upload.adapter
  ) {
    return doc
  }

  const expectedURL = generateFilePathOrURL({
    collectionSlug: collection.slug,
    config,
    filename,
    relative: true,
    urlOrPath: undefined,
  })

  if (url !== expectedURL) {
    return doc
  }

  try {
    normalizeStorageKey({ key: filename })
  } catch {
    return doc
  }

  const original: OriginalFileData = {
    filename,
    filesize,
    mimeType,
    url,
  }
  if (typeof doc.width === 'number') {
    original.width = doc.width
  }
  if (typeof doc.height === 'number') {
    original.height = doc.height
  }

  return {
    ...doc,
    original,
  }
}

/** Recover local originals separately for each locale of a migrated document. */
export function withLegacyLocalFileData({
  collection,
  config,
  doc,
}: {
  collection: SanitizedCollectionConfig
  config: Pick<Config, 'routes' | 'serverURL'>
  doc: Record<string, unknown>
}): Record<string, unknown> {
  if (!collection.upload.localized || !isEntryObject(doc.filename)) {
    return withLegacyUploadFileData({ collection, config, doc })
  }
  let result = doc
  for (const locale of getFileLocales({ collection, doc })) {
    const slice = getExactFileDocument({ collection, doc, locale })
    const file = withLegacyUploadFileData({ collection, config, doc: slice })
    if (file !== slice) {
      result = setFileLocale({ collection, doc: result, file, locale })
    }
  }
  return result
}

export const withLegacyCloudUploadFileData = async <T extends Record<string, unknown>>({
  collection,
  doc,
  req,
}: {
  collection: CollectionConfig
  doc: T
  req: PayloadRequest
}): Promise<T> => {
  const sanitized = req.payload.collections[collection.slug]?.config
  if (sanitized?.upload?.localized && isEntryObject(doc.filename)) {
    let result: Record<string, unknown> = doc
    for (const locale of getFileLocales({ collection: sanitized, doc })) {
      const slice = getExactFileDocument({ collection: sanitized, doc, locale })
      const file = await withLegacyCloudUploadFileData({ collection, doc: slice, req })
      if (file !== slice) {
        result = setFileLocale({ collection: sanitized, doc: result, file, locale })
      }
    }
    return result as T
  }

  const stored = withLegacyUploadFileData({ collection, config: req.payload.config, doc })
  const operations =
    typeof collection.upload === 'object' ? collection.upload.fileOperations : undefined

  if (
    isManagedUpload({ doc: stored }) ||
    !operations?.hasLegacyFile ||
    typeof stored.filename !== 'string' ||
    typeof stored.url !== 'string' ||
    typeof stored.filesize !== 'number' ||
    typeof stored.mimeType !== 'string'
  ) {
    return stored as T
  }

  if (!(await operations.hasLegacyFile({ doc: stored, req }))) {
    return stored as T
  }

  const variants =
    stored.variants && typeof stored.variants === 'object'
      ? Object.fromEntries(
          Object.entries(stored.variants).map(([name, value]) => [
            name,
            value && typeof value === 'object'
              ? { ...value, _objectKey: stored._objectKey, prefix: stored.prefix }
              : value,
          ]),
        )
      : stored.variants

  return Object.assign({}, doc, stored, {
    original: {
      _objectKey: stored._objectKey,
      filename: stored.filename,
      filesize: stored.filesize,
      height: stored.height,
      mimeType: stored.mimeType,
      prefix: stored.prefix,
      url: stored.url,
      width: stored.width,
    },
    variants,
  })
}

const isEntryObject = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value)

/** Without a storage adapter, an entry is Payload-managed only when its URL is Payload's file route. */
const hasPayloadFileURL = ({
  collection,
  doc,
  entry,
  filename,
  req,
  role,
}: {
  collection: SanitizedCollectionConfig
  doc: Record<string, unknown>
  entry: Record<string, unknown>
  filename: string
  req: PayloadRequest
  role: StoredFileRole
}): boolean => {
  const getFileURL = ({ isOriginal }: { isOriginal: boolean }) =>
    generateFilePathOrURL({
      collectionSlug: collection.slug,
      config: req.payload.config,
      filename,
      isOriginal,
      relative: true,
      urlOrPath: undefined,
    })

  if (
    entry.url ===
    getFileURL({ isOriginal: role.type === 'original' && shouldRequestOriginal({ doc }) })
  ) {
    return true
  }

  // Archiving can rename the original away from the main file while retaining its role query.
  return role.type === 'original' && entry.url === getFileURL({ isOriginal: true })
}

const resolveStorageKey = ({
  collection,
  entry,
  filename,
}: {
  collection: SanitizedCollectionConfig
  entry: Record<string, unknown>
  filename: string
}): string => {
  const operations = collection.upload.fileOperations
  const key = operations
    ? operations.resolveStorageKey({
        _objectKey: typeof entry._objectKey === 'string' ? entry._objectKey : undefined,
        filename,
        prefix: typeof entry.prefix === 'string' ? entry.prefix : undefined,
      })
    : filename

  return normalizeStorageKey({ key })
}

const validateRole = ({ role }: { role: StoredFileRole }): void => {
  if (role.type === 'size' && (!role.sizeKey || role.sizeKey.includes('/'))) {
    throw new Error('A stored variant requires a safe size key')
  }
}
