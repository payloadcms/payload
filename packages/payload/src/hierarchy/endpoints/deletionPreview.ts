import type { Endpoint } from '../../config/types.js'
import type { Where } from '../../types/index.js'

import { APIError } from '../../errors/index.js'
import {
  getHierarchyDeletionPreview,
  type HierarchyDeletionPreviewSelection,
} from '../getHierarchyDeletionPreview.js'

function isSelection(value: unknown): value is HierarchyDeletionPreviewSelection {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return false
  }

  return Object.values(value).every(
    (entry) =>
      entry &&
      typeof entry === 'object' &&
      !Array.isArray(entry) &&
      (!('all' in entry) || typeof entry.all === 'boolean') &&
      (!('ids' in entry) ||
        (Array.isArray(entry.ids) &&
          entry.ids.every((id: unknown) => typeof id === 'string' || typeof id === 'number'))),
  )
}

export const hierarchyDeletionPreviewEndpoint: Endpoint = {
  handler: async (req) => {
    if (!req.user || !req.json) {
      throw new APIError('Authentication is required to preview hierarchy deletion', 401)
    }

    const body: unknown = await req.json()
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new APIError('Invalid hierarchy deletion preview request', 400)
    }
    const {
      permanentlyDelete,
      permanentlyDeleteAssignedDocuments,
      search,
      selections,
      viewType,
      where,
    } = body as Record<string, unknown>
    if (
      typeof permanentlyDelete !== 'boolean' ||
      (permanentlyDeleteAssignedDocuments !== undefined &&
        typeof permanentlyDeleteAssignedDocuments !== 'boolean') ||
      !isSelection(selections) ||
      (search !== undefined && typeof search !== 'string') ||
      (viewType !== undefined && viewType !== 'trash') ||
      (where !== undefined && (typeof where !== 'object' || where === null || Array.isArray(where)))
    ) {
      throw new APIError('Invalid hierarchy deletion preview request', 400)
    }

    const items = await getHierarchyDeletionPreview({
      permanentlyDelete,
      permanentlyDeleteAssignedDocuments,
      req,
      search,
      selections,
      viewType,
      where: where as undefined | Where,
    })

    return Response.json({ items })
  },
  method: 'post',
  path: '/hierarchy/deletion-preview',
}
