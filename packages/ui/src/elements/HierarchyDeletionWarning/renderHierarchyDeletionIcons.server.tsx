import type { PayloadRequest } from 'payload'
import type { ReactNode } from 'react'

import { renderCollectionIcon } from '../CollectionIcon/index.server.js'

type Args = {
  collectionSlugs: string[]
  req: PayloadRequest
}

type Result = {
  icons: Record<string, ReactNode>
}

export const renderHierarchyDeletionIcons = ({ collectionSlugs, req }: Args): Result => {
  if (!req.user) {
    throw new Error('Unauthorized')
  }

  const icons: Result['icons'] = {}

  for (const collectionSlug of new Set(collectionSlugs)) {
    const collection = req.payload.collections[collectionSlug]?.config
    if (!collection) {
      continue
    }

    icons[collectionSlug] = renderCollectionIcon({
      collectionConfig: collection,
      importMap: req.payload.importMap,
      placement: 'table-cell',
      sizeVariant: 'small',
    })
  }

  return { icons }
}
