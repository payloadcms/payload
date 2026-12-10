import type { ServerFunction, Where } from 'payload'
import type {
  HierarchyDeletionPreviewItem,
  HierarchyDeletionPreviewSelection,
} from 'payload/internal'

import { APIError } from 'payload'
import { getHierarchyDeletionPreview } from 'payload/internal'

type Args = {
  permanentlyDelete: boolean
  search?: string
  selections: HierarchyDeletionPreviewSelection
  viewType?: 'trash'
  where?: Where
}

type Result = {
  items: HierarchyDeletionPreviewItem[]
}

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

export const getHierarchyDeletionPreviewHandler: ServerFunction<Args, Promise<Result>> = async ({
  permanentlyDelete,
  req,
  search,
  selections,
  viewType,
  where,
}) => {
  if (!req.user) {
    throw new APIError('Authentication is required to preview hierarchy deletion', 401)
  }

  if (
    typeof permanentlyDelete !== 'boolean' ||
    !isSelection(selections) ||
    (search !== undefined && typeof search !== 'string') ||
    (viewType !== undefined && viewType !== 'trash') ||
    (where !== undefined && (typeof where !== 'object' || where === null || Array.isArray(where)))
  ) {
    throw new APIError('Invalid hierarchy deletion preview request', 400)
  }

  const items = await getHierarchyDeletionPreview({
    permanentlyDelete,
    req,
    search,
    selections,
    viewType,
    where,
  })

  return { items }
}
