import fs from 'node:fs/promises'
import path from 'node:path'

import type { JsonObject, PayloadRequest } from '../../types/index.js'
import type { StoredFileRole } from '../../uploads/fileVersioning/types.js'
import type { FileSize } from '../../uploads/types.js'
import type { Collection } from '../config/types.js'

import { executeAccess } from '../../auth/executeAccess.js'
import { hasWhereAccessResult } from '../../auth/types.js'
import { combineQueries } from '../../database/combineQueries.js'
import { APIError, Forbidden, NotFound } from '../../errors/index.js'
import { assertCanWriteLocalizedFile } from '../../uploads/assertFileFieldAccess.js'
import { replaceStoredFileReferences } from '../../uploads/fileVersioning/archive.js'
import {
  removeUnreferencedStagedObjects,
  scheduleUnreferencedFileCleanup,
} from '../../uploads/fileVersioning/cleanup.js'
import {
  abortFileOperationScope,
  beginFileOperationScope,
  completeFileOperationScope,
  runFileOperationPlan,
} from '../../uploads/fileVersioning/fileOperationManager.js'
import { copyLocalFile } from '../../uploads/fileVersioning/localStorage.js'
import { normalizeStorageKey } from '../../uploads/fileVersioning/naming.js'
import {
  collectStoredFiles,
  getStoredFileIdentity,
  getUploadFileEntries,
  getUploadFileObject,
  withLegacyCloudUploadFileData,
} from '../../uploads/fileVersioning/storedFiles.js'
import { getSafeFileName, getUnplannedSafeFileName } from '../../uploads/getSafeFilename.js'
import { startDocumentUploadWrite } from '../../uploads/inFlightUploads.js'
import { getExactFileDocument, requireFileLocale } from '../../uploads/localizedFile.js'
import { assertNoCompetingUploadSession } from '../../uploads/sessions/operations.js'
import { commitTransaction } from '../../utilities/commitTransaction.js'
import { initTransaction } from '../../utilities/initTransaction.js'
import { killTransaction } from '../../utilities/killTransaction.js'
import { getLatestCollectionVersion } from '../../versions/getLatestCollectionVersion.js'
import { saveVersion } from '../../versions/saveVersion.js'
import { buildAfterOperation } from './utilities/buildAfterOperation.js'
import { buildBeforeOperation } from './utilities/buildBeforeOperation.js'
import { updateDocument } from './utilities/update.js'

export type RenameFileArguments = {
  collection: Collection
  depth?: number
  disableTransaction?: boolean
  draft?: boolean
  filename: string
  id: number | string
  overrideAccess?: boolean
  req: PayloadRequest
}

/** Renames the current managed file set without changing its bytes. */
export const renameFileOperation = async (
  incomingArgs: RenameFileArguments,
): Promise<JsonObject> => {
  let args = { ...incomingArgs, data: { filename: incomingArgs.filename } }
  const { req } = args
  beginFileOperationScope({ req })

  try {
    const shouldCommit = !args.disableTransaction && (await initTransaction(req))
    args = await buildBeforeOperation({
      args,
      collection: args.collection.config,
      operation: 'updateByID',
      overrideAccess: args.overrideAccess ?? false,
    })

    const { id, collection, draft = false, overrideAccess = false } = args
    const { filename } = args.data
    if (!collection.config.upload) {
      throw new APIError('This collection does not support file rename.', 400)
    }

    const access = overrideAccess
      ? true
      : await executeAccess(
          { id, slug: collection.config.slug, data: { filename }, req },
          collection.config.access.update,
        )
    const where = combineQueries({ id: { equals: id } }, access)
    const fileLocale = collection.config.upload.localized
      ? requireFileLocale({ collection: collection.config, req })
      : undefined
    const query = { collection: collection.config.slug, locale: fileLocale ?? 'all', req, where }
    startDocumentUploadWrite({ id, collection: collection.config, req })
    const current = draft
      ? await getLatestCollectionVersion({
          id,
          config: collection.config,
          payload: req.payload,
          query,
          req,
        })
      : await req.payload.db.findOne(query)

    if (!current) {
      throw hasWhereAccessResult(access) ? new Forbidden(req.t) : new NotFound(req.t)
    }
    await assertNoCompetingUploadSession({ id: current.id, collection: collection.config, req })
    const fileDocument = fileLocale
      ? getExactFileDocument({
          collection: collection.config,
          doc: current,
          locale: fileLocale,
        })
      : current
    if (collection.config.upload.localized && !overrideAccess) {
      await assertCanWriteLocalizedFile({
        collection: collection.config,
        data: { ...fileDocument, filename },
        doc: fileDocument,
        operation: 'update',
        req,
      })
    }
    const stored = await withLegacyCloudUploadFileData({
      collection: collection.config,
      doc: fileDocument as JsonObject,
      req,
    })
    const operations = collection.config.upload.fileOperations
    const storedFiles = collectStoredFiles({ collection: collection.config, doc: stored, req })
    const oldOriginal = (stored.original as { filename?: string } | undefined)?.filename
    const oldFilename = oldOriginal ?? (stored.filename as string | undefined)

    if (!oldFilename || !storedFiles.length) {
      throw new APIError('This upload has no managed files to rename.', 400)
    }

    const { newStem } = validateRename({ filename, oldFilename })
    const mainStem = path.posix.parse(stored.filename as string).name
    if (newStem === mainStem) {
      throw new APIError('The upload already has this filename.', 400)
    }

    const hasDefaultRole = ({ roles }: { roles: StoredFileRole[] }) =>
      roles.some(({ type }) => type === 'default')
    const getNextFilename = ({ key, roles }: { key: string; roles: StoredFileRole[] }) => {
      const previousFilename = path.posix.basename(key)
      if (!hasDefaultRole({ roles }) && roles.some(({ type }) => type === 'original')) {
        return `${newStem}${path.posix.extname(previousFilename)}`
      }
      const suffix = previousFilename.startsWith(mainStem)
        ? previousFilename.slice(mainStem.length)
        : `-${previousFilename}`

      return `${newStem}${suffix}`
    }
    // The main file keeps the requested name; other files take a counter if they collide with it.
    const plannedKeys = new Set(
      storedFiles.filter(hasDefaultRole).map((file) =>
        getStoredFileIdentity({
          key: path.posix.join(path.posix.dirname(file.key), getNextFilename(file)),
        }),
      ),
    )
    const replacements = new Map<string, string>()
    for (const file of storedFiles) {
      const isMainFile = hasDefaultRole(file)
      let nextFilename = getNextFilename(file)
      const directory = path.posix.dirname(file.key)
      let nextKey = path.posix.join(directory, nextFilename)
      let nextIdentity = getStoredFileIdentity({
        key: nextKey,
      })
      const extension = path.posix.extname(nextFilename)
      const stem = nextFilename.slice(0, -extension.length || undefined)
      let collisionNumber = 1
      while (!isMainFile && plannedKeys.has(nextIdentity)) {
        nextFilename = `${stem}-${collisionNumber}${extension}`
        nextKey = path.posix.join(directory, nextFilename)
        nextIdentity = getStoredFileIdentity({
          key: nextKey,
        })
        collisionNumber++
      }
      plannedKeys.add(nextIdentity)
      const key = normalizeStorageKey({ key: nextKey })
      replacements.set(getStoredFileIdentity(file), key)
    }
    // Files are copied before the old ones are removed, so one file cannot take another file's current name.
    const currentKeys = new Set(storedFiles.map((file) => getStoredFileIdentity(file)))
    for (const [from, to] of replacements) {
      const toIdentity = getStoredFileIdentity({ key: to })
      if (toIdentity !== from && currentKeys.has(toIdentity)) {
        throw new APIError(`This upload already uses the filename ${path.posix.basename(to)}.`, 400)
      }
    }

    if (collection.config.upload.localized) {
      for (const filename of new Set(
        [...replacements.values()].map((key) => path.posix.basename(key)),
      )) {
        await getSafeFileName({
          collectionSlug: collection.config.slug,
          desiredFilename: filename,
          prefix: typeof stored.prefix === 'string' ? stored.prefix : undefined,
          req,
          requireExactName: true,
          reserve: true,
        })
      }
    }

    const renamed = replaceStoredFileReferences({
      files: storedFiles,
      replacements,
      version: stored,
    })
    if (!renamed) {
      throw new APIError('The upload has no files to rename.', 400)
    }

    const requestTimeEntries = getUploadFileEntries({
      collection: collection.config,
      doc: stored,
      req,
    }).filter(({ status }) => status === 'requestTime')

    // A dynamic main file has no file of its own. It is built from the original and shares its name.
    const renamedOriginal = renamed.original as { filename?: string } | undefined
    if (
      requestTimeEntries.some(({ role }) => role.type === 'default') &&
      renamedOriginal?.filename
    ) {
      renamed.filename = renamedOriginal.filename
    }

    // A size with no stored file has no file to copy, so only its name changes.
    const renamedVariants = (renamed.variants ?? {}) as Record<string, FileSize | null>
    const usedNames = new Set([
      renamed.filename,
      renamedOriginal?.filename,
      ...Object.values(renamedVariants).map((variant) => variant?.filename),
    ])
    for (const { role } of requestTimeEntries) {
      if (role.type !== 'size') {
        continue
      }

      const variant = getUploadFileObject({ doc: renamed, role }) as FileSize | undefined

      if (typeof variant?.filename !== 'string') {
        continue
      }
      const suffix = variant.filename.startsWith(mainStem)
        ? variant.filename.slice(mainStem.length)
        : `-${variant.filename}`
      variant.filename = await getUnplannedSafeFileName({
        canUseName: (name) => !usedNames.has(name),
        collectionSlug: collection.config.slug,
        desiredFilename: `${newStem}${suffix}`,
        excludeDocumentID: id,
        prefix: variant.prefix ?? undefined,
        req,
        reserve: collection.config.upload.localized,
        staticPath: operations ? undefined : collection.config.upload.staticDir,
      })
      usedNames.add(variant.filename)
    }

    const staticDir = collection.config.upload.staticDir
    const result = await runFileOperationPlan({
      cleanupStagedAfterWriteFailure: (objects) =>
        removeUnreferencedStagedObjects({ collection: collection.config, objects, req }),
      req,
      stage: async ({ trackStagedObject }) => {
        for (const file of storedFiles) {
          const to = replacements.get(getStoredFileIdentity(file))!
          if (!operations && staticDir) {
            try {
              await copyLocalFile({ from: file.key, staticDir, to })
            } catch (err) {
              if ((err as NodeJS.ErrnoException).code === 'EEXIST') {
                throw new APIError(`A file named ${path.posix.basename(to)} already exists.`, 409)
              }
              throw err
            }
            trackStagedObject({
              key: to,
              remove: () => fs.rm(path.join(staticDir, to), { force: true }),
            })
          } else if (operations?.copy) {
            // Keep source files readable until the document update and its transaction succeed.
            try {
              await operations.copy({ from: file.key, req, to, trackStagedObject })
            } catch (err) {
              if (isStorageCollision({ err })) {
                throw new APIError(`A file named ${path.posix.basename(to)} already exists.`, 409)
              }
              throw err
            }
          } else {
            throw new APIError('No safe copy operation is available for this upload.', 400)
          }
        }
      },
      write: async () => {
        if (collection.config.versions) {
          const previousVersions = await req.payload.db.findVersions({
            collection: collection.config.slug,
            limit: 1,
            req,
            where: { parent: { equals: id } },
          })

          if (!previousVersions.docs.length) {
            await saveVersion({
              id,
              collection: collection.config,
              docWithLocales: collection.config.upload.localized ? current : stored,
              draft: false,
              operation: 'update',
              payload: req.payload,
              req,
            })
          }
        }

        const data = {
          filename: renamed.filename,
          original: renamed.original,
          url: renamed.url,
          variants: renamed.variants,
          ...(draft ? { _status: 'draft' } : {}),
        }
        const updated = await updateDocument({
          id,
          autosave: false,
          collectionConfig: collection.config,
          config: req.payload.config,
          data,
          depth: args.depth ?? 0,
          docWithLocales: (collection.config.upload.localized ? current : stored) as never,
          draftArg: draft,
          fallbackLocale: req.fallbackLocale!,
          filesToUpload: [],
          locale: req.locale!,
          overrideAccess,
          overrideLock: false,
          payload: req.payload,
          req,
          select: undefined!,
          shouldManageLocalFiles: false,
          showHiddenFields: false,
        })

        await scheduleUnreferencedFileCleanup({
          candidates: storedFiles,
          collection: collection.config,
          req,
        })
        return updated
      },
    })

    const finalResult = await buildAfterOperation({
      args,
      collection: collection.config,
      operation: 'updateByID',
      overrideAccess,
      result,
    })

    if (shouldCommit) {
      await commitTransaction(req)
    }
    await completeFileOperationScope({ req })
    return finalResult as JsonObject
  } catch (err) {
    await killTransaction(req)
    await abortFileOperationScope({ req })
    throw err
  }
}

const validateRename = ({ filename, oldFilename }: { filename: string; oldFilename: string }) => {
  if (
    typeof filename !== 'string' ||
    !filename ||
    filename === '.' ||
    filename === '..' ||
    filename.includes('/') ||
    filename.includes('\\') ||
    filename.includes('\0')
  ) {
    throw new APIError('Invalid filename.', 400)
  }

  const oldExtension = path.posix.extname(oldFilename)
  const newExtension = path.posix.extname(filename)
  if (oldExtension.toLowerCase() !== newExtension.toLowerCase()) {
    throw new APIError('The new filename must keep the original file extension.', 400)
  }

  return {
    newStem: filename.slice(0, -newExtension.length || undefined),
  }
}

const isStorageCollision = ({ err }: { err: unknown }): boolean => {
  if (!err || typeof err !== 'object') {
    return false
  }

  const { name, code, message, statusCode } = err as {
    code?: number | string
    message?: string
    name?: string
    statusCode?: number
  }

  return (
    code === 'EEXIST' ||
    code === 'PreconditionFailed' ||
    code === 412 ||
    name === 'PreconditionFailed' ||
    statusCode === 409 ||
    statusCode === 412 ||
    Boolean(message?.includes('Storage destination already exists'))
  )
}
