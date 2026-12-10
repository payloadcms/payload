import type { ServerFunction } from 'payload'
import type {
  HierarchyDeletionPreviewItem,
  HierarchyDeletionPreviewModes,
  HierarchyDeletionPreviewRequest,
  HierarchyDeletionPreviewRequestsByMode,
} from 'payload/internal'
import type { ReactNode } from 'react'

import { APIError } from 'payload'
import { getHierarchyDeletionPreviews } from 'payload/internal'

import { renderHierarchyDeletionIcons } from './renderHierarchyDeletionIcons.server.js'

type Args = {
  requestsByMode: HierarchyDeletionPreviewRequestsByMode
}

type Result = {
  icons: Record<string, ReactNode>
  modes: HierarchyDeletionPreviewModes
}

function isSelection(value: unknown): value is HierarchyDeletionPreviewRequest['selections'] {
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

function isPreviewRequest(value: unknown): value is HierarchyDeletionPreviewRequest {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return false
  }
  const request = value as Partial<HierarchyDeletionPreviewRequest>
  return (
    typeof request.permanentlyDelete === 'boolean' &&
    (request.bulk === undefined || typeof request.bulk === 'boolean') &&
    isSelection(request.selections) &&
    (request.search === undefined || typeof request.search === 'string') &&
    (request.viewType === undefined || request.viewType === 'trash') &&
    (request.where === undefined ||
      (typeof request.where === 'object' &&
        request.where !== null &&
        !Array.isArray(request.where)))
  )
}

function getCollectionSlugs(items: HierarchyDeletionPreviewItem[]): string[] {
  const slugs = new Set<string>()
  const visit = (item: HierarchyDeletionPreviewItem) => {
    slugs.add(item.collectionSlug)
    item.children.forEach(visit)
  }
  items.forEach(visit)
  return [...slugs]
}

export const getHierarchyDeletionPreviewHandler: ServerFunction<Args, Promise<Result>> = async ({
  req,
  requestsByMode,
}) => {
  if (!req.user) {
    throw new APIError('Authentication is required to preview hierarchy deletion', 401)
  }
  if (
    !requestsByMode ||
    typeof requestsByMode !== 'object' ||
    ![requestsByMode.trash, requestsByMode.permanent].every(isPreviewRequest)
  ) {
    throw new APIError('Invalid hierarchy deletion preview request', 400)
  }

  const modes = await getHierarchyDeletionPreviews({ req, requestsByMode })
  let icons: Result['icons'] = {}
  try {
    icons = renderHierarchyDeletionIcons({
      collectionSlugs: getCollectionSlugs([...modes.trash.items, ...modes.permanent.items]),
      req,
    }).icons
  } catch {
    // The document list still works when a custom hierarchy icon fails to render.
  }

  return { icons, modes }
}
