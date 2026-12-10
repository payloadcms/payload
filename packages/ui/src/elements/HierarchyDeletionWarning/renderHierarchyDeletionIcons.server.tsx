import type { PayloadRequest } from 'payload'

import React from 'react'

import { RenderServerComponent } from '../RenderServerComponent/index.js'

type Args = {
  collectionSlugs: string[]
  req: PayloadRequest
}

type Result = {
  icons: Record<string, React.ReactNode>
}

export const renderHierarchyDeletionIcons = ({ collectionSlugs, req }: Args): Result => {
  if (!req.user) {
    throw new Error('Unauthorized')
  }

  const icons: Result['icons'] = {}

  for (const collectionSlug of new Set(collectionSlugs)) {
    const collection = req.payload.collections[collectionSlug]?.config
    const hierarchy = collection?.hierarchy
    if (!hierarchy) {
      continue
    }

    const component = hierarchy.admin.components.Icon
    icons[collectionSlug] = RenderServerComponent({
      clientProps: { size: 16, sizeVariant: 'small' },
      Component: component,
      importMap: req.payload.importMap,
      key: `hierarchy-deletion-icon-${collectionSlug}`,
    })
  }

  return { icons }
}
