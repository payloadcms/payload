import type { PayloadRequest, Where } from '../types/index.js'

import { appendVersionToQueryKey } from '../versions/drafts/appendVersionToQueryKey.js'
import { buildFilenameWhere } from './transformers/resolveUploadDocument.js'

export type UploadSessionRetry = { objectKey: string; targetID: number | string }

type Args = {
  collectionSlug: string
  excludeDocumentID?: number | string
  filename: string
  matchAnyPrefix?: boolean
  path: string
  prefix?: string
  req: PayloadRequest
  sessionRetry?: UploadSessionRetry
}

export const docWithFilenameExists = async ({
  collectionSlug,
  excludeDocumentID,
  filename,
  matchAnyPrefix = false,
  prefix,
  req,
  sessionRetry,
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

  const filenameWhere: Where = constraints.length > 1 ? { and: constraints } : filenameCondition

  const locales =
    upload?.localized && req.payload.config.localization
      ? req.payload.config.localization.localeCodes
      : [undefined]
  for (const locale of locales) {
    // A nontransactional form save can write its file before its version fails. Only the
    // signed session can reuse that object, on its original document and in its own locale.
    const where: Where =
      sessionRetry && locale === req.locale
        ? {
            and: [
              filenameWhere,
              {
                or: [
                  { id: { not_equals: sessionRetry.targetID } },
                  {
                    and: ['_objectKey', 'original._objectKey'].map((field) => ({
                      or: [
                        { [field]: { not_equals: sessionRetry.objectKey } },
                        { [field]: { exists: false } },
                      ],
                    })),
                  },
                ],
              },
            ],
          }
        : filenameWhere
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
