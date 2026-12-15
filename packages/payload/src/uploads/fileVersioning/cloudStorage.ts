import type { SanitizedCollectionConfig } from '../../collections/config/types.js'
import type { JsonObject, PayloadRequest } from '../../types/index.js'
import type { ProviderOriginal } from '../generateFileData/utils/getUploadStorage.js'
import type { FileToSave } from '../types.js'
import type { StagedObject } from './fileOperationManager.js'

import { APIError } from '../../errors/APIError.js'
import { saveVersion } from '../../versions/saveVersion.js'
import {
  getExactFileDocument,
  getFileFieldNames,
  getFileLocales,
  setFileLocale,
} from '../localizedFile.js'
import {
  collectStoredFiles as collectSavedFiles,
  removeUnreferencedStagedObjects,
  scheduleUnreferencedFileCleanup,
} from './cleanup.js'
import { runFileCreationPlan, runFileOperationPlan } from './fileOperationManager.js'
import {
  collectStoredFiles,
  getNextFileDocument,
  getStoredFileIdentity,
  withLegacyCloudUploadFileData,
} from './storedFiles.js'

/** Request context keys that carry one upload's cloud storage state. */
const cloudStorageStateKeys = [
  '_payloadCloudStorage',
  '_payloadManagedCloudMetadata',
  '_payloadManagedCloudStorage',
  '_payloadVerifiedProviderOriginal',
  'skipCloudStorage',
]

/**
 * Removes the caller's cloud storage state from `req.context`, for a nested file operation that
 * shares the caller's context. Returns a function that puts the caller's values back.
 */
export const hideCloudStorageState = ({ req }: { req: PayloadRequest }): (() => void) => {
  const restoreCloudStorageState = captureContextKeys({ keys: cloudStorageStateKeys, req })

  for (const key of cloudStorageStateKeys) {
    delete req.context?.[key]
  }

  return restoreCloudStorageState
}

/** Preserve the caller's cloud flags; nested Local API calls can replace req.context. */
export const captureCloudHookState = ({ req }: { req: PayloadRequest }): (() => void) =>
  captureContextKeys({
    keys: ['_payloadManagedCloudStorage', '_payloadManagedCloudMetadata'],
    req,
  })

/** The adapter stages one scalar file. Create has already grouped its fields by locale. */
async function stageCloudFiles({
  collection,
  data,
  files,
  req,
  trackStagedObject,
}: {
  collection: SanitizedCollectionConfig
  data: JsonObject
  files: FileToSave[]
  req: PayloadRequest
  trackStagedObject: (object: StagedObject) => void
}): Promise<Record<string, unknown>> {
  const locale =
    collection.upload.localized && data.filename && typeof data.filename === 'object'
      ? req.locale
      : undefined
  const file = locale ? getExactFileDocument({ collection, doc: data, locale }) : data
  trackClientUploadOriginal({ collection, data: file, req, trackStagedObject })
  const { metadata } = await collection.upload.fileOperations!.stage({
    data: file,
    files,
    req,
    trackStagedObject,
  })
  if (locale) {
    const merged = setFileLocale({ collection, doc: data, file: { ...file, ...metadata }, locale })
    const fileFields = getFileFieldNames(collection)
    for (const [key, value] of Object.entries(metadata)) {
      if (!fileFields.has(key)) {
        merged[key] = value
      }
    }
    if ('prefix' in file) {
      merged.prefix = file.prefix
    }
    Object.assign(data, merged)
  } else {
    Object.assign(data, metadata)
  }
  return metadata
}

export const runCloudFileCreation = async <T>({
  collection,
  data,
  files,
  req,
  write,
}: {
  collection: SanitizedCollectionConfig
  data: JsonObject
  files: FileToSave[]
  req: PayloadRequest
  write: () => Promise<T>
}): Promise<T> => {
  const operations = collection.upload.fileOperations

  if (
    !operations ||
    req.context?.skipCloudStorage ||
    (files.length === 0 && !req.context?._payloadVerifiedProviderOriginal)
  ) {
    return write()
  }

  let metadata: Record<string, unknown> = {}

  return runFileCreationPlan({
    cleanupStagedAfterWriteFailure: ({ objects, req }) =>
      removeUnreferencedStagedObjects({ collection, objects, req }),
    req,
    stage: async ({ trackStagedObject }) => {
      metadata = await stageCloudFiles({ collection, data, files, req, trackStagedObject })
    },
    // Create's version and afterChange hooks run after the database insert. The
    // outer create operation restores the previous guard after those hooks finish.
    write: () => {
      req.context ??= {}
      req.context._payloadManagedCloudStorage = true
      req.context._payloadManagedCloudMetadata = metadata
      return write()
    },
  })
}

export const runCloudFileUpdate = async <T>({
  id,
  collection,
  current,
  data,
  files,
  req,
  write,
}: {
  collection: SanitizedCollectionConfig
  current: JsonObject
  data: JsonObject
  files: FileToSave[]
  id: number | string
  req: PayloadRequest
  write: () => Promise<T>
}): Promise<T> => {
  const operations = collection.upload.fileOperations
  if (
    collection.upload.localized &&
    data.prefix !== undefined &&
    (data.prefix ?? '') !== (current.prefix ?? '') &&
    getFileLocales({ collection, doc: current }).some((locale) => locale !== req.locale)
  ) {
    throw new APIError(req.t('error:invalidRequestArgs', { args: 'prefix' }), 400)
  }
  const storedCurrent = operations
    ? await withLegacyCloudUploadFileData({ collection, doc: current, req })
    : current
  const nextFiles = collectStoredFiles({
    collection,
    doc: getNextFileDocument({ collection, current: storedCurrent, data, req }),
    req,
    trustGenerated: true,
  })
  const currentFiles = collectStoredFiles({ collection, doc: storedCurrent, req })
  const nextIdentities = new Set(nextFiles.map(getStoredFileIdentity))
  const hasStoredFileChange =
    nextIdentities.size !== currentFiles.length ||
    currentFiles.some((file) => !nextIdentities.has(getStoredFileIdentity(file)))

  if (
    !operations ||
    req.context?.skipCloudStorage ||
    (files.length === 0 && !req.context?._payloadVerifiedProviderOriginal && !hasStoredFileChange)
  ) {
    return write()
  }

  let metadata: Record<string, unknown> = {}

  return runFileOperationPlan({
    cleanupStagedAfterWriteFailure: ({ objects, req }) =>
      removeUnreferencedStagedObjects({ collection, objects, req }),
    req,
    stage: async ({ trackStagedObject }) => {
      if (files.length === 0 && !req.context?._payloadVerifiedProviderOriginal) {
        return
      }
      metadata = await stageCloudFiles({ collection, data, files, req, trackStagedObject })
    },
    write: async () => {
      if (collection.versions && storedCurrent !== current) {
        await persistLegacyCloudVersions({ id, collection, current: storedCurrent, req })
      }

      const result = await withCloudHookGuard({
        metadata,
        req,
        write,
      })

      await scheduleUnreferencedFileCleanup({
        candidates: await collectSavedFiles({ collection, doc: storedCurrent, req }),
        collection,
        req,
      })

      return result
    },
  })
}

/** Track a verified client-uploaded source, retaining it if another document still references it. */
const trackClientUploadOriginal = ({
  collection,
  data,
  req,
  trackStagedObject,
}: {
  collection: SanitizedCollectionConfig
  data: JsonObject
  req: PayloadRequest
  trackStagedObject: (object: StagedObject) => void
}): void => {
  const verifiedOriginal = req.context?._payloadVerifiedProviderOriginal as
    | ProviderOriginal
    | undefined

  // The session owns its source until it completes or expires, including across failed saves.
  if (!verifiedOriginal || verifiedOriginal.uploadSessionID !== undefined) {
    return
  }

  const original = collectStoredFiles({ collection, doc: data, req, trustGenerated: true }).find(
    ({ key, roles }) =>
      key === verifiedOriginal.key && roles.some((role) => role.type === 'original'),
  )

  if (!original) {
    return
  }

  const object: StagedObject = {
    key: original.key,
    remove: () => collection.upload.fileOperations!.delete({ key: original.key, req }),
  }

  trackStagedObject({
    key: object.key,
    remove: () => removeUnreferencedStagedObjects({ collection, objects: [object], req }),
  })
}

const persistLegacyCloudVersions = async ({
  id,
  collection,
  current,
  req,
}: {
  collection: SanitizedCollectionConfig
  current: JsonObject
  id: number | string
  req: PayloadRequest
}): Promise<void> => {
  let page = 1
  let hasVersions = false

  while (true) {
    const versions = await req.payload.db.findVersions<JsonObject>({
      collection: collection.slug,
      limit: 100,
      page,
      req,
      where: { parent: { equals: id } },
    })

    for (const row of versions.docs) {
      hasVersions = true
      const version = await withLegacyCloudUploadFileData({
        collection,
        doc: row.version,
        req,
      })
      if (version === row.version) {
        continue
      }

      await req.payload.db.updateVersion({
        id: row.id,
        collection: collection.slug,
        req,
        versionData: {
          createdAt: row.createdAt,
          latest: row.latest,
          parent: row.parent,
          publishedLocale: row.publishedLocale,
          updatedAt: row.updatedAt,
          version,
        },
      })
    }

    if (versions.docs.length < 100) {
      break
    }
    page += 1
  }

  if (!hasVersions) {
    await saveVersion({
      id,
      collection,
      docWithLocales: current,
      draft: false,
      operation: 'update',
      payload: req.payload,
      req,
    })
  }
}

const withCloudHookGuard = async <T>({
  metadata,
  req,
  write,
}: {
  metadata: Record<string, unknown>
  req: PayloadRequest
  write: () => Promise<T>
}): Promise<T> => {
  const restoreCloudHookState = captureCloudHookState({ req })
  req.context ??= {}
  req.context._payloadManagedCloudStorage = true
  req.context._payloadManagedCloudMetadata = metadata

  try {
    return await write()
  } finally {
    restoreCloudHookState()
  }
}

/** Returns a function that puts back the current values of `keys` in `req.context`. */
const captureContextKeys = ({
  keys,
  req,
}: {
  keys: string[]
  req: PayloadRequest
}): (() => void) => {
  const previousState = keys.map((key) => ({
    hasProperty: Object.hasOwn(req.context ?? {}, key),
    key,
    value: req.context?.[key],
  }))

  return () => {
    req.context ??= {}
    for (const { hasProperty, key, value } of previousState) {
      if (hasProperty) {
        req.context[key] = value
      } else {
        delete req.context[key]
      }
    }
  }
}
