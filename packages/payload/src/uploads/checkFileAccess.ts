import type { Collection, TypeWithID } from '../collections/config/types.js'
import type { PayloadRequest, Where } from '../types/index.js'

import { executeAccess } from '../auth/executeAccess.js'
import { Forbidden } from '../errors/Forbidden.js'
import { resolveUploadDocument } from './transformers/resolveUploadDocument.js'

export const checkFileAccess = async ({
  collection,
  currentDocument,
  documentID,
  filename,
  prefix,
  req,
}: {
  collection: Collection
  currentDocument?: TypeWithID
  documentID?: number | string
  filename: string
  prefix?: string
  req: PayloadRequest
}): Promise<TypeWithID | undefined> => {
  if (filename.includes('../') || filename.includes('..\\')) {
    throw new Forbidden(req.t)
  }
  const { config } = collection

  const accessResult = await executeAccess(
    {
      id: documentID ?? currentDocument?.id,
      slug: config.slug,
      data: { filename },
      isReadingStaticFile: true,
      req,
    },
    config.access.read,
  )

  if (currentDocument) {
    if (typeof accessResult !== 'object') {
      return currentDocument
    }
    const permitted = await resolveUploadDocument({
      collection,
      filename,
      prefix,
      req,
      where: { and: [{ id: { equals: currentDocument.id } }, accessResult] },
    })
    if (!permitted) {
      throw new Forbidden(req.t)
    }
    return permitted
  }

  const constraints: Where[] = []

  if (typeof accessResult === 'object') {
    constraints.push(accessResult)
  }

  if (typeof prefix === 'string') {
    constraints.push({ prefix: { equals: prefix } })
  }

  if (constraints.length > 0 || documentID !== undefined) {
    const doc =
      documentID === undefined
        ? await resolveUploadDocument({
            collection,
            filename,
            prefix,
            req,
            where: typeof accessResult === 'object' ? accessResult : undefined,
          })
        : await req.payload.db.findOne({
            collection: config.slug,
            locale: req.locale ?? undefined,
            req,
            where: { and: [{ id: { equals: documentID } }, ...constraints] },
          })

    if (!doc) {
      throw new Forbidden(req.t)
    }

    return doc
  }
}
