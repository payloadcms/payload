import type { JsonObject, PayloadRequest } from '../../types/index.js'
import type { Collection, TypeWithID } from '../config/types.js'

import { executeAccess } from '../../auth/executeAccess.js'
import { combineQueries } from '../../database/combineQueries.js'
import { Forbidden, NotFound, ValidationError } from '../../errors/index.js'
import { assertFileFieldAccess } from '../../uploads/assertFileFieldAccess.js'
import { hideCloudStorageState } from '../../uploads/fileVersioning/cloudStorage.js'
import {
  abortFileOperationScope,
  beginFileOperationScope,
  completeFileOperationScope,
  shareFileOperationScope,
} from '../../uploads/fileVersioning/fileOperationManager.js'
import {
  isolateRestoreRequest,
  runScalarFileRestore,
} from '../../uploads/fileVersioning/restore.js'
import {
  getUploadFileEntries,
  withLegacyCloudUploadFileData,
} from '../../uploads/fileVersioning/storedFiles.js'
import {
  completeFileData,
  getExactFileDocument,
  getFileFieldNames,
} from '../../uploads/localizedFile.js'
import { assertNoCompetingUploadSession } from '../../uploads/sessions/operations.js'
import { withRestoreVersionWrite } from '../../uploads/sessions/withRestoreVersionWrite.js'
import { assertNoValidationWrite } from '../../utilities/assertNoValidationWrite.js'
import { commitTransaction } from '../../utilities/commitTransaction.js'
import { hasDraftsEnabled } from '../../utilities/getVersionsConfig.js'
import { initTransaction } from '../../utilities/initTransaction.js'
import { isolateObjectProperty } from '../../utilities/isolateObjectProperty.js'
import { killTransaction } from '../../utilities/killTransaction.js'
import { resolveSelect } from '../../utilities/resolveSelect.js'
import { sanitizeSelect } from '../../utilities/sanitizeSelect.js'
import { appendVersionToQueryKey } from '../../versions/drafts/appendVersionToQueryKey.js'
import { findVersionByIDOperation } from './findVersionByID.js'
import { buildAfterOperation } from './utilities/buildAfterOperation.js'
import { buildBeforeOperation } from './utilities/buildBeforeOperation.js'
import { updateDocument } from './utilities/update.js'

type Args = {
  collection: Collection
  depth?: number
  id: number | string
  locale?: string
  overrideAccess?: boolean
  req: PayloadRequest
}

/** Restore only the requested file, leaving the latest values of all other fields in place. */
export async function restoreFileVersionOperation(incomingArgs: Args): Promise<JsonObject> {
  const {
    collection: { config: collection },
    locale,
    req: incoming,
  } = incomingArgs
  assertNoValidationWrite(incoming)
  const { config, db } = incoming.payload
  if (!collection.upload?.localized || !collection.versions) {
    throw new NotFound(incoming.t)
  }
  if (!locale || !config.localization || !config.localization.localeCodes.includes(locale)) {
    throw new ValidationError(
      {
        collection: collection.slug,
        errors: [{ message: incoming.t('validation:required'), path: 'locale' }],
      },
      incoming.t,
    )
  }

  const req = isolateObjectProperty(isolateRestoreRequest({ req: incoming }), [
    'locale',
    'fallbackLocale',
    'operation',
  ])
  shareFileOperationScope({ owner: incoming, req })
  req.locale = locale
  req.fallbackLocale = null
  req.operation = 'update'
  beginFileOperationScope({ req })
  const restoreCloudState = hideCloudStorageState({ req })
  let ownsTransaction = false
  try {
    ownsTransaction = await initTransaction(req)
    const args = await buildBeforeOperation({
      args: { ...incomingArgs, draft: hasDraftsEnabled(collection), req },
      collection,
      operation: 'restoreVersion',
      overrideAccess: incomingArgs.overrideAccess,
    })
    const { id, depth = 0, overrideAccess = false } = args
    let row: { parent: number | string; version: JsonObject } | undefined
    if (overrideAccess) {
      const { docs } = await db.findVersions<JsonObject>({
        collection: collection.slug,
        limit: 1,
        locale: 'all',
        pagination: false,
        req,
        where: { id: { equals: id } },
      })
      row = docs[0]
    } else {
      await findVersionByIDOperation(
        { id, collection: args.collection, depth: 0, overrideAccess: false, req },
        {
          onRawVersion: (version) => {
            row = version
          },
        },
      )
    }
    if (!row) {
      throw new NotFound(req.t)
    }
    const parentID = row.parent
    const selected = await withLegacyCloudUploadFileData({
      collection,
      doc: getExactFileDocument({ collection, doc: row.version, locale }),
      req,
    })
    const fieldNames = getFileFieldNames(collection)
    const fileData = (file: JsonObject) => completeFileData({ collection, file })
    const draft = hasDraftsEnabled(collection)
    const data = { ...fileData(selected), ...(draft && { _status: 'draft' }) }
    const accessArgs = { id: parentID, slug: collection.slug, data, req }
    const read = overrideAccess || (await executeAccess(accessArgs, collection.access.read))
    const update = overrideAccess || (await executeAccess(accessArgs, collection.access.update))
    const query = {
      collection: collection.slug,
      locale,
      req,
      where: combineQueries(combineQueries({ id: { equals: parentID } }, read), update),
    }
    const parent = await db.findOne<JsonObject & TypeWithID>(query)
    if (!parent) {
      throw typeof read === 'object' || typeof update === 'object'
        ? new Forbidden(req.t)
        : new NotFound(req.t)
    }
    if (collection.trash && parent.deletedAt) {
      throw new Forbidden(req.t)
    }
    await assertNoCompetingUploadSession({ id: parent.id, collection, req })
    let current = parent
    let expectedVersion: { id: number | string; updatedAt: string } | undefined
    if (draft) {
      const {
        docs: [latest],
      } = await db.findVersions<JsonObject>({
        collection: collection.slug,
        limit: 1,
        locale,
        pagination: false,
        req,
        sort: '-updatedAt',
        where: { and: [{ parent: { equals: parentID } }, { latest: { equals: true } }] },
      })
      if (latest) {
        expectedVersion = { id: latest.id, updatedAt: latest.updatedAt }
        if (typeof update === 'object' || typeof read === 'object') {
          const { docs: allowed } = await db.findVersions({
            collection: collection.slug,
            limit: 1,
            locale,
            pagination: false,
            req,
            select: { id: true },
            where: combineQueries(
              { id: { equals: latest.id } },
              appendVersionToQueryKey(query.where),
            ),
          })
          if (!allowed.length) {
            throw new Forbidden(req.t)
          }
        }
        current = { ...latest.version, id: parentID }
      }
    }
    if (collection.trash && current.deletedAt) {
      throw new Forbidden(req.t)
    }
    const currentFile = getExactFileDocument({ collection, doc: current, locale })
    if (!overrideAccess) {
      const fields = collection.flattenedFields.filter(
        ({ name }) => fieldNames.has(name) || (draft && name === '_status'),
      )
      await assertFileFieldAccess({
        id: parentID,
        collection,
        data,
        doc: currentFile,
        fields,
        operation: 'update',
        req,
        siblingData: data,
      })
      await assertFileFieldAccess({
        id: parentID,
        collection,
        data: selected,
        doc: selected,
        fields,
        operation: 'read',
        req,
        siblingData: selected,
      })
    }
    const entries = getUploadFileEntries({ collection, doc: selected, req })
    if (
      !selected.filename ||
      !entries.length ||
      entries.some(({ status }) => status === 'unmanaged')
    ) {
      throw new ValidationError(
        {
          collection: collection.slug,
          errors: [{ locale, message: req.t('upload:noFile'), path: 'filename' }],
        },
        req.t,
      )
    }
    const select = sanitizeSelect({
      fields: collection.flattenedFields,
      select: resolveSelect({ config: collection.select, operation: 'restoreVersion', req }),
    })
    const result = await runScalarFileRestore({
      id: parentID,
      collection,
      current: currentFile,
      destinationPrefix: currentFile.prefix ?? '',
      req,
      selected,
      write: (file) =>
        withRestoreVersionWrite({
          id: parentID,
          collection,
          expectedVersion,
          req,
          write: (writeReq) =>
            updateDocument({
              id: parentID,
              autosave: false,
              collectionConfig: collection,
              config,
              data: fileData(file),
              depth,
              docWithLocales: current,
              draftArg: draft,
              fallbackLocale: null,
              filesToUpload: [],
              locale,
              overrideAccess,
              overrideLock: false,
              payload: req.payload,
              req: writeReq,
              select,
              shouldManageLocalFiles: false,
              showHiddenFields: false,
            }),
        }),
    })
    const finalResult = await buildAfterOperation({
      args,
      collection,
      operation: 'restoreVersion',
      overrideAccess,
      result,
    })
    if (ownsTransaction) {
      await commitTransaction(req)
    }
    await completeFileOperationScope({ req })
    return finalResult
  } catch (err) {
    if (ownsTransaction) {
      await killTransaction(req)
    }
    await abortFileOperationScope({ req })
    throw err
  } finally {
    restoreCloudState()
  }
}
