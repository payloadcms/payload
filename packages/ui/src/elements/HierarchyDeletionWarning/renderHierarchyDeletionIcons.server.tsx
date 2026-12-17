import type { PayloadRequest } from 'payload'
import type { ReactNode } from 'react'

import React from 'react'

// eslint-disable-next-line payload/no-imports-from-exports-dir -- Preserve the client boundary in server-rendered icons
import { CollectionIcon } from '../../exports/client/index.js'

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

    icons[collectionSlug] = (
      <CollectionIcon collectionSlug={collectionSlug} placement="table-cell" />
    )
  }

  return { icons }
}
