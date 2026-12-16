import type { CollectionConfig, Document, PayloadRequest } from 'payload'

import type { NestedDocsPluginConfig } from '../types.js'

export const getDocumentID = ({ value }: { value: unknown }): number | string | undefined => {
  const id = value && typeof value === 'object' && 'id' in value ? value.id : value
  if (
    (typeof id === 'string' && id.length > 0) ||
    (typeof id === 'number' && Number.isFinite(id))
  ) {
    return id
  }
}

export const getParents = async (
  req: PayloadRequest,
  pluginConfig: Pick<
    NestedDocsPluginConfig,
    'generateLabel' | 'generateURL' | 'overrideAccess' | 'parentFieldSlug'
  >,
  collection: CollectionConfig,
  doc: Record<string, unknown>,
  docs: Array<Record<string, unknown>> = [],
): Promise<Document[]> => {
  const parentSlug = pluginConfig?.parentFieldSlug || 'parent'
  const overrideAccess = pluginConfig?.overrideAccess ?? true
  const parents: Document[] = []
  const visited = new Set([getDocumentID({ value: doc.id })])
  let value = doc[parentSlug]
  let id = getDocumentID({ value })

  while (id !== undefined && !visited.has(id)) {
    visited.add(id)
    const parent: Document =
      overrideAccess && value !== null && typeof value === 'object'
        ? value
        : await req.payload.findByID({
            id,
            collection: collection.slug,
            depth: 0,
            disableErrors: true,
            overrideAccess,
            req,
          })

    if (!parent) {
      break
    }

    value = parent[parentSlug]
    id = getDocumentID({ value })
    parents.push(
      !overrideAccess && typeof value === 'object' && value !== null
        ? { ...parent, [parentSlug]: id }
        : parent,
    )
  }

  return [...parents.reverse(), ...docs]
}
