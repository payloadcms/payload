import type { SanitizedCollectionConfig } from '../collections/config/types.js'
import type { JsonObject, PayloadRequest } from '../types/index.js'

import { executeAccess } from '../auth/executeAccess.js'
import { updateByIDOperation } from '../collections/operations/updateByID.js'
import { APIError } from '../errors/APIError.js'
import { isolateObjectProperty } from '../utilities/isolateObjectProperty.js'
import { assertFileFieldAccess } from './assertFileFieldAccess.js'
import { shareFileOperationScope } from './fileVersioning/fileOperationManager.js'
import { runScalarFileRestore } from './fileVersioning/restore.js'
import {
  getUploadFileEntries,
  withLegacyCloudUploadFileData,
} from './fileVersioning/storedFiles.js'
import {
  completeFileData,
  getExactFileDocument,
  getFileFieldNames,
  requireFileLocale,
} from './localizedFile.js'

type CopyArgs = {
  collection: SanitizedCollectionConfig
  fromLocale: string
  id: number | string
  req: PayloadRequest
  toLocale: string
}

/** Check access and ownership for all requested locales before staging the first copy. */
export async function prepareLocalizedFileCopy({
  id,
  collection,
  destinationPrefix,
  doc,
  fromLocale,
  operation,
  overrideAccess,
  req,
  toLocale,
}: {
  destinationPrefix?: string
  doc: JsonObject
  operation: 'create' | 'update'
  overrideAccess?: boolean
} & CopyArgs): Promise<() => Promise<JsonObject>> {
  const sourceReq = isolateObjectProperty(req, ['fallbackLocale', 'locale'])
  sourceReq.locale = fromLocale
  sourceReq.fallbackLocale = false
  requireFileLocale({ collection, req: sourceReq })
  const targetReq = isolateObjectProperty(sourceReq, 'locale')
  targetReq.locale = toLocale
  requireFileLocale({ collection, req: targetReq })
  shareFileOperationScope({ owner: req, req: targetReq })
  const source = getExactFileDocument({ collection, doc, locale: fromLocale })
  if (!overrideAccess) {
    await req.payload.findByID({
      id,
      collection: collection.slug,
      depth: 0,
      draft: true,
      fallbackLocale: false,
      locale: fromLocale,
      overrideAccess: false,
      req: sourceReq,
    })
  }
  if (operation === 'update' && !source.filename) {
    return () => Promise.resolve({})
  }
  if (!overrideAccess) {
    const fields = collection.flattenedFields.filter(({ name }) =>
      getFileFieldNames(collection).has(name),
    )
    await assertFileFieldAccess({
      id,
      collection,
      data: source,
      doc: source,
      fields,
      operation: 'read',
      req: sourceReq,
      siblingData: source,
    })
    const target =
      operation === 'create' ? {} : getExactFileDocument({ collection, doc, locale: toLocale })
    if (operation === 'create') {
      await executeAccess(
        { slug: collection.slug, data: source, req: targetReq },
        collection.access.create,
      )
    }
    await assertFileFieldAccess({
      id: operation === 'create' ? undefined : id,
      collection,
      data: source,
      doc: target,
      fields,
      operation,
      req: targetReq,
      siblingData: source,
    })
  }
  const selected = await withLegacyCloudUploadFileData({ collection, doc: source, req: sourceReq })
  const entries = getUploadFileEntries({ collection, doc: selected, req: sourceReq })
  if (
    !selected.filename ||
    !entries.length ||
    entries.some((entry) => entry.status === 'unmanaged')
  ) {
    throw new APIError(req.t('error:unableToCopy'), 400)
  }
  return () =>
    runScalarFileRestore({
      id,
      collection,
      current: {},
      destinationPrefix,
      req: targetReq,
      selected,
      write: (file) => Promise.resolve(completeFileData({ collection, file })),
    })
}

export async function copyLocalizedFile(args: Parameters<typeof prepareLocalizedFileCopy>[0]) {
  const copy = await prepareLocalizedFileCopy(args)
  return copy()
}

export function copyFileToLocale({
  id,
  collection,
  data,
  fromLocale,
  overwrite,
  req,
  toLocale,
}: { data: JsonObject; overwrite: boolean } & CopyArgs) {
  if (!collection.upload?.localized || fromLocale === toLocale) {
    throw new APIError(req.t('error:invalidRequestArgs', { args: 'fromLocale, toLocale' }), 400)
  }
  const targetReq = isolateObjectProperty(req, ['fallbackLocale', 'locale'])
  targetReq.locale = toLocale
  targetReq.fallbackLocale = false
  shareFileOperationScope({ owner: req, req: targetReq })
  requireFileLocale({ collection, req: targetReq })
  const names = getFileFieldNames(collection)
  const ordinaryData = Object.fromEntries(Object.entries(data).filter(([name]) => !names.has(name)))
  return updateByIDOperation({
    id,
    collection: req.payload.collections[collection.slug]!,
    copyFromLocale: { fromLocale, overwrite },
    data: ordinaryData,
    draft: true,
    overrideAccess: false,
    req: targetReq,
  })
}
