import { randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'

import type { SanitizedCollectionConfig } from '../../collections/config/types.js'
import type { JsonObject, PayloadRequest } from '../../types/index.js'
import type { StoredFileList } from './types.js'

import { APIError } from '../../errors/APIError.js'
import { ValidationError } from '../../errors/ValidationError.js'
import { deepCopyObject } from '../../utilities/deepCopyObject.js'
import { deepFreeze } from '../../utilities/deepFreeze.js'
import { isolateObjectProperty } from '../../utilities/isolateObjectProperty.js'
import { getSafeFileName } from '../getSafeFilename.js'
import {
  completeFileData,
  getExactFileDocument,
  getFileLocales,
  setFileLocale,
} from '../localizedFile.js'
import {
  getTransformDefinitionError,
  getTransformStateError,
} from '../transformState/validateTransformState.js'
import { archiveOutgoingLocalFiles, replaceStoredFileReferences } from './archive.js'
import { removeUnreferencedStagedObjects, scheduleUnreferencedFileCleanup } from './cleanup.js'
import { runFileOperationPlan, shareFileOperationScope } from './fileOperationManager.js'
import { copyLocalFile } from './localStorage.js'
import { getArchivedFilename, normalizeStorageKey } from './naming.js'
import { runRequestTimeFileRestore } from './restoreRequestTime.js'
import {
  collectStoredFiles,
  getStoredFileIdentity,
  getUploadFileEntries,
  getUploadFileObject,
  getUploadFileObjects,
  withLegacyCloudUploadFileData,
} from './storedFiles.js'

export type FileRestoreArgs<T> = {
  collection: SanitizedCollectionConfig
  /** A whole-document restore copies a key shared across locales only once. */
  copiedKeys?: Map<string, string>
  current: JsonObject
  destinationPrefix?: string
  id: number | string
  req: PayloadRequest
  selected: JsonObject
  write: (restored: JsonObject) => Promise<T>
}

/**
 * The request for a restore of an upload document. A restore can run inside another upload
 * operation, so it must not use that upload's file, sizes or edits. It shares `req.context` with
 * the caller; use `hideCloudStorageState` to keep the caller's cloud storage state out of it.
 */
export const isolateRestoreRequest = ({ req }: { req: PayloadRequest }): PayloadRequest => {
  const isolated = isolateObjectProperty(req, ['file', 'payloadUploadSizes', 'query'])
  isolated.file = undefined
  isolated.payloadUploadSizes = undefined
  isolated.query = { ...req.query }
  delete isolated.query.uploadEdits
  shareFileOperationScope({ owner: req, req: isolated })
  return isolated
}

/**
 * Restores the selected version's files. Stored files are copied. A version with a file built at
 * request time keeps that file request-time, and never gets new stored files.
 */
export const runFileRestore = async <T>(args: FileRestoreArgs<T>): Promise<T> => {
  if (args.collection.upload.localized) {
    const { collection, current, selected } = args
    const copiedKeys = new Map<string, string>()
    const locales = [
      ...new Set([
        ...getFileLocales({ collection, doc: selected }),
        ...getFileLocales({ collection, doc: current }),
      ]),
    ]
    const restoreNext = (index: number, restored: JsonObject): Promise<T> => {
      const locale = locales[index]
      if (!locale) {
        return args.write(restored)
      }
      const req = isolateObjectProperty(args.req, ['locale', 'fallbackLocale'])
      req.locale = locale
      req.fallbackLocale = null
      shareFileOperationScope({ owner: args.req, req })
      return runScalarFileRestore({
        ...args,
        copiedKeys,
        current: getExactFileDocument({ collection, doc: current, locale }),
        req,
        selected: getExactFileDocument({ collection, doc: selected, locale }),
        write: (file) =>
          restoreNext(
            index + 1,
            setFileLocale({
              collection,
              doc: restored,
              file: completeFileData({ collection, file }),
              locale,
            }),
          ),
      })
    }
    return restoreNext(0, selected)
  }
  return runScalarFileRestore(args)
}

export const runScalarFileRestore = async <T>(args: FileRestoreArgs<T>): Promise<T> => {
  await assertRestoredTransformsValid(args)

  const entries = getUploadFileEntries({
    collection: args.collection,
    doc: args.selected,
    req: args.req,
  })
  return entries.some(({ status }) => status === 'requestTime')
    ? runRequestTimeFileRestore({ ...args, runStoredRestore: runStoredFileRestore })
    : runStoredFileRestore(args)
}

/** Copies the selected stored files before making that version current. */
export const runStoredFileRestore = async <T>({
  id,
  collection,
  copiedKeys,
  current,
  destinationPrefix,
  req,
  selected,
  write,
}: FileRestoreArgs<T>): Promise<T> => {
  const stored = await withLegacyCloudUploadFileData({
    collection,
    doc: selected,
    req,
  })
  const configuredSizeKeys = new Set(collection.upload.variants?.map(({ name }) => name) ?? [])
  const storedFiles: StoredFileList = collectStoredFiles({ collection, doc: stored, req }).flatMap(
    (file) => {
      const roles = file.roles.filter(
        (role) => role.type !== 'size' || configuredSizeKeys.has(role.sizeKey),
      )
      return roles.length ? [{ ...file, roles }] : []
    },
  )
  const selectedVariants =
    stored.variants && typeof stored.variants === 'object' && !Array.isArray(stored.variants)
      ? stored.variants
      : {}
  const currentVariants =
    current.variants && typeof current.variants === 'object' && !Array.isArray(current.variants)
      ? current.variants
      : {}
  // SQL adapters flatten variant groups, so clearing the group alone leaves its fields behind.
  const restoredVariants = Object.fromEntries(
    [...new Set([...Object.keys(currentVariants), ...Object.keys(selectedVariants)])].map(
      (sizeKey) => [
        sizeKey,
        configuredSizeKeys.has(sizeKey) && selectedVariants[sizeKey]
          ? selectedVariants[sizeKey]
          : {
              _objectKey: null,
              _stored: null,
              filename: null,
              filesize: null,
              height: null,
              mimeType: null,
              prefix: null,
              url: null,
              width: null,
            },
      ],
    ),
  )
  const selectedForCurrent = { ...stored, variants: restoredVariants }
  if (destinationPrefix !== undefined && collection.upload.fileOperations) {
    // Source keys have already been collected. Give each destination its own metadata.
    const destination = deepCopyObject(selectedForCurrent)
    for (const { value } of getUploadFileObjects({ doc: destination })) {
      if (typeof value.filename === 'string') {
        value.prefix = destinationPrefix
      }
    }
    Object.assign(selectedForCurrent, destination)
  }

  const staticDir = collection.upload.staticDir
  const cloudOperations = collection.upload.fileOperations
  if (
    storedFiles.length &&
    !cloudOperations &&
    (collection.upload.disableLocalStorage || !staticDir)
  ) {
    throw new APIError('No configured storage adapter can restore this file.', 400)
  }

  const currentStored = await withLegacyCloudUploadFileData({
    collection,
    doc: current,
    req,
  })
  const currentFiles = collectStoredFiles({ collection, doc: currentStored, req })

  if (!storedFiles.length && !currentFiles.length) {
    return write(selectedForCurrent)
  }

  const currentIdentities = new Set(currentFiles.map(getStoredFileIdentity))
  const replacements = copiedKeys ?? new Map<string, string>()
  let restored: JsonObject = selectedForCurrent

  return runFileOperationPlan({
    cleanupStagedAfterWriteFailure: ({ objects, req }) =>
      removeUnreferencedStagedObjects({ collection, objects, req }),
    req,
    stage: async ({ trackStagedObject }) => {
      for (const file of storedFiles) {
        const identity = getStoredFileIdentity(file)
        if (
          replacements.has(identity) ||
          (!collection.upload.localized && currentIdentities.has(identity))
        ) {
          continue
        }

        const directory = path.posix.dirname(file.key)
        const filename = getArchivedFilename({
          filename: path.posix.basename(file.key),
          versionID: randomUUID(),
        })
        if (collection.upload.localized) {
          await getSafeFileName({
            collectionSlug: collection.slug,
            desiredFilename: filename,
            prefix:
              destinationPrefix ??
              (typeof selected.prefix === 'string' ? selected.prefix : undefined),
            req,
            requireExactName: true,
            reserve: true,
          })
        }
        let key = directory === '.' ? filename : `${directory}/${filename}`
        if (cloudOperations && destinationPrefix !== undefined) {
          const entry = getUploadFileObject({ doc: stored, role: file.roles[0]! })
          const logicalDirectory = path.posix.dirname(String(entry!.filename))
          key = normalizeStorageKey({
            key: cloudOperations.resolveStorageKey({
              _objectKey: typeof entry!._objectKey === 'string' ? entry!._objectKey : undefined,
              filename: path.posix.join(logicalDirectory, filename),
              prefix: destinationPrefix,
            }),
          })
        }

        if (!cloudOperations && staticDir) {
          await copyLocalFile({ from: file.key, staticDir, to: key })
          trackStagedObject({
            key,
            remove: () => fs.rm(path.join(staticDir, key), { force: true }),
          })
        } else if (cloudOperations) {
          await cloudOperations.copy({ from: file.key, req, to: key, trackStagedObject })
        } else {
          throw new Error('No storage operation can restore this file')
        }
        replacements.set(identity, key)
      }

      restored =
        replaceStoredFileReferences({
          files: storedFiles,
          replacements,
          version: selectedForCurrent,
        }) ?? selectedForCurrent
    },
    write: async ({ trackStagedObject }) => {
      // Localized restores use fresh keys, checking that each source still exists.
      // History can retain the outgoing keys in place until the last reference is pruned.
      if (staticDir && !collection.upload.disableLocalStorage && !collection.upload.localized) {
        await archiveOutgoingLocalFiles({
          id,
          collection,
          current,
          next: restored,
          req,
          trackStagedObject,
        })
      }

      const result = await write(restored)

      await scheduleUnreferencedFileCleanup({
        candidates: currentFiles,
        collection,
        req,
      })

      return result
    },
  })
}

/**
 * A restore writes the version's `_transforms` again, so it must pass the current schema and the
 * `validate` of each declared key, as an update that supplies it would. A rule can change after the
 * version was saved. This runs before any file work, so a failed check changes nothing.
 */
async function assertRestoredTransformsValid({
  collection,
  req,
  selected,
}: Pick<FileRestoreArgs<unknown>, 'collection' | 'req' | 'selected'>): Promise<void> {
  if (selected._transforms === null || selected._transforms === undefined) {
    return
  }

  const snapshot = deepFreeze(deepCopyObject(selected))
  const error =
    getTransformStateError({
      original: selected.original,
      transformers: req.payload.config.upload?.transformers ?? [],
      value: selected._transforms,
    }) ??
    (await getTransformDefinitionError({
      collectionSlug: collection.slug,
      doc: selected,
      originalDoc: snapshot,
      req,
      transforms: selected._transforms,
    }))

  if (error) {
    throw new ValidationError({ collection: collection.slug, errors: [error], req }, req.t)
  }
}
