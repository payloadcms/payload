import type { PayloadRequest, Where } from '../types/index.js'

import { appendVersionToQueryKey } from '../versions/drafts/appendVersionToQueryKey.js'
import { buildFilenameWhere } from './transformers/resolveUploadDocument.js'

type Args = {
  collectionSlug: string
  excludeDocumentID?: number | string
  filename: string
  matchAnyPrefix?: boolean
  path: string
  prefix?: string
  req: PayloadRequest
}

export const docWithFilenameExists = async ({
  collectionSlug,
  excludeDocumentID,
  filename,
  matchAnyPrefix = false,
  prefix,
  req,
}: Args): Promise<boolean> => {
  const collection = req.payload.collections[collectionSlug]?.config
  const upload = collection?.upload
  const hasPrefixField = (collection?.fields ?? []).some(
    (field) => 'name' in field && field.name === 'prefix',
  )
  const filenameCondition = buildFilenameWhere({
    filename,
    variants: upload && typeof upload === 'object' ? upload.variants : undefined,
  })

  const constraints: Where[] = [filenameCondition]

  if (!matchAnyPrefix && typeof prefix === 'string' && hasPrefixField) {
    constraints.push({ prefix: { equals: prefix } })
  }

  if (excludeDocumentID !== undefined && !upload?.localized) {
    constraints.push({ id: { not_equals: excludeDocumentID } })
  }

  const where: Where = constraints.length > 1 ? { and: constraints } : filenameCondition

  const locales =
    upload?.localized && req.payload.config.localization
      ? req.payload.config.localization.localeCodes
      : [undefined]
  for (const locale of locales) {
    if (
      await req.payload.db.findOne({
        collection: collectionSlug,
        locale,
        req,
        select: { id: true },
        where,
      })
    ) {
      return true
    }
    if (locale && collection?.versions?.drafts) {
      const { docs } = await req.payload.db.findVersions({
        collection: collectionSlug,
        limit: 1,
        locale,
        pagination: false,
        req,
        select: { id: true },
        where: { and: [{ latest: { equals: true } }, appendVersionToQueryKey(where)] },
      })
      if (docs.length) {
        return true
      }
    }
  }
  return false
}
