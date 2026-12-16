import type { CollectionConfig, Document, PayloadRequest } from 'payload'

import type { NestedDocsPluginConfig } from '../types.js'

type GetParentChainResult = {
  /**
   * True when one of the ancestors points back at the document the traversal started from
   */
  isCircularToSelf: boolean
  parents: Document[]
}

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
  const { parents } = await getParentChain({ collection, doc, docs, pluginConfig, req })

  return parents
}

/**
 * Walks up the parent field from `doc` to the root, returning the ancestors ordered from the root
 * down. Stops as soon as an ancestor repeats, so a circular hierarchy cannot make the traversal
 * query the database forever. The plugin's parent `filterOptions` only rejects cycles in the
 * locale being saved, so cycles can still reach the database through other locales, custom
 * `filterOptions`, migrations or direct adapter writes.
 */
export const getParentChain = async ({
  collection,
  doc,
  docs = [],
  pluginConfig,
  req,
}: {
  collection: CollectionConfig
  doc: Record<string, unknown>
  docs?: Array<Record<string, unknown>>
  pluginConfig: Pick<NestedDocsPluginConfig, 'overrideAccess' | 'parentFieldSlug'>
  req: PayloadRequest
}): Promise<GetParentChainResult> => {
  const parentSlug = pluginConfig?.parentFieldSlug || 'parent'
  const overrideAccess = pluginConfig?.overrideAccess ?? true
  const parents: Document[] = []
  const startingDocID = getDocumentID({ value: doc.id })
  const visitedIDs = new Set<string>()

  if (startingDocID !== undefined) {
    visitedIDs.add(String(startingDocID))
  }

  let value = doc[parentSlug]
  let id = getDocumentID({ value })

  while (id !== undefined) {
    if (visitedIDs.has(String(id))) {
      const isCircularToSelf = startingDocID !== undefined && String(id) === String(startingDocID)

      if (!isCircularToSelf) {
        req.payload.logger.warn(
          `Nested Docs plugin found a circular parent relationship in the "${collection.slug}" collection. Stopped building breadcrumbs at the document with ID ${String(id)}.`,
        )
      }

      return { isCircularToSelf, parents: [...parents.reverse(), ...docs] }
    }

    visitedIDs.add(String(id))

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

  return { isCircularToSelf: false, parents: [...parents.reverse(), ...docs] }
}
