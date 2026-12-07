import type { SanitizedCollectionConfig } from '../collections/config/types.js'
import type { FlattenedField } from '../fields/config/types.js'
import type { JsonObject, PayloadRequest } from '../types/index.js'

import { Forbidden } from '../errors/index.js'
import { getFileFieldNames } from './localizedFile.js'

export async function assertCanWriteLocalizedFile({
  collection,
  data,
  doc,
  operation,
  req,
}: {
  collection: SanitizedCollectionConfig
  data: JsonObject
  doc: JsonObject
  operation: 'create' | 'update'
  req: PayloadRequest
}) {
  const names = getFileFieldNames(collection)
  await assertFileFieldAccess({
    id: doc.id,
    collection,
    data,
    doc,
    fields: collection.flattenedFields.filter(({ name }) => names.has(name)),
    operation,
    req,
    siblingData: data,
  })
}

export async function assertFileFieldAccess(args: {
  collection: SanitizedCollectionConfig
  data: JsonObject
  doc: JsonObject
  fields: FlattenedField[]
  id?: number | string
  operation: 'create' | 'read' | 'update'
  req: PayloadRequest
  siblingData: JsonObject
}): Promise<void> {
  for (const field of args.fields) {
    const policy = field.access?.[args.operation]
    if (policy && !(await policy(args))) {
      throw new Forbidden(args.req.t)
    }
    if (field.type === 'group') {
      await assertFileFieldAccess({
        ...args,
        fields: field.flattenedFields,
        siblingData: args.siblingData[field.name] ?? {},
      })
    }
  }
}
