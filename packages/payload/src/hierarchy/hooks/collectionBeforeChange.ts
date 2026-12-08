import type {
  CollectionBeforeChangeHook,
  CollectionConfig,
  JsonObject,
  PayloadRequest,
  TypeWithID,
} from '../../index.js'

import { NotFound } from '../../errors/NotFound.js'
import { hasDraftsEnabled } from '../../utilities/getVersionsConfig.js'

type Args = {
  parentFieldName: string
}

export const hierarchyCollectionBeforeChange =
  ({ parentFieldName }: Args): CollectionBeforeChangeHook =>
  async ({ collection, data, draft, operation, originalDoc, req }) => {
    const submittedParent = data[parentFieldName]
    const parent = submittedParent !== undefined ? submittedParent : originalDoc?.[parentFieldName]

    if (parent == null) {
      return data
    }

    const documentId = originalDoc?.id ?? data.id
    const parentId = typeof parent === 'object' && 'id' in parent ? parent.id : parent
    const hasDrafts = hasDraftsEnabled(collection)
    const hasParentChanged =
      (operation === 'create' || operation === 'update' || operation === 'validate') &&
      submittedParent !== undefined &&
      submittedParent !== originalDoc?.[parentFieldName]
    const isPublishing = hasDrafts && data._status !== undefined && data._status !== 'draft'

    if (!hasParentChanged && !isPublishing) {
      if (
        draft !== false ||
        operation !== 'update' ||
        !hasDrafts ||
        submittedParent === undefined ||
        documentId == null
      ) {
        return data
      }

      // For draft-enabled collections, originalDoc can be the latest draft.
      const storedDoc = await req.payload.db.findOne<JsonObject & TypeWithID>({
        collection: collection.slug,
        joins: false,
        req,
        select: { [parentFieldName]: true },
        where: { id: { equals: documentId } },
      })

      if (storedDoc?.[parentFieldName] === parentId) {
        return data
      }
    }

    if (parentId === documentId) {
      throw new Error('Document cannot be its own parent')
    }

    await validateNoCircularReference({
      collection,
      currentDocId: documentId,
      parentFieldName,
      parentId,
      req,
      shouldValidatePublished: draft === undefined ? data._status !== 'draft' : !draft,
    })

    return data
  }

async function validateNoCircularReference({
  collection,
  currentDocId,
  parentFieldName,
  parentId,
  req,
  shouldValidatePublished,
}: {
  collection: CollectionConfig
  currentDocId?: number | string
  parentFieldName: string
  parentId: number | string
  req: PayloadRequest
  shouldValidatePublished: boolean
}) {
  async function checkAncestor({
    ancestorId,
    draft,
    visitedNodes = new Set(),
  }: {
    ancestorId: number | string
    draft: boolean
    visitedNodes?: Set<string>
  }): Promise<void> {
    const nodeKey = `${collection.slug}:${ancestorId}`

    if (visitedNodes.has(nodeKey)) {
      throw new Error('Circular reference detected: the parent chain contains a loop')
    }

    if (ancestorId === currentDocId) {
      throw new Error('Document cannot be nested beneath one of its descendants')
    }

    visitedNodes.add(nodeKey)

    try {
      const ancestor = (await req.payload.findByID({
        id: ancestorId,
        collection: collection.slug,
        depth: 0,
        draft,
        overrideAccess: true,
        req,
        select: { [parentFieldName]: true },
        showHiddenFields: true,
      })) as JsonObject
      const nextParent = ancestor?.[parentFieldName]

      if (nextParent === null || nextParent === undefined) {
        return
      }

      const nextParentId =
        typeof nextParent === 'object' && 'id' in nextParent ? nextParent.id : nextParent

      if (typeof nextParentId === 'string' || typeof nextParentId === 'number') {
        return checkAncestor({ ancestorId: nextParentId, draft, visitedNodes })
      }
    } catch (error) {
      if (error instanceof NotFound) {
        return
      }

      throw error
    }
  }

  if (shouldValidatePublished || !hasDraftsEnabled(collection)) {
    await checkAncestor({ ancestorId: parentId, draft: false })
  }
  if (hasDraftsEnabled(collection)) {
    await checkAncestor({ ancestorId: parentId, draft: true })
  }
}
