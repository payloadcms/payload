import type { ServerFunction } from 'payload'

import React from 'react'

import { RenderServerComponent } from '../RenderServerComponent/index.js'

type Args = {
  collectionSlugs: string[]
}

type Result = {
  icons: Record<string, React.ReactNode>
}

export const renderHierarchyDeletionIcons: ServerFunction<Args, Result> = ({
  collectionSlugs,
  req,
}) => {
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

    const component = hierarchy.admin.components.SmallIcon ?? hierarchy.admin.components.Icon
    icons[collectionSlug] = RenderServerComponent({
      clientProps: { size: 16 },
      Component: component,
      importMap: req.payload.importMap,
      key: `hierarchy-deletion-icon-${collectionSlug}`,
    })
  }

  return { icons }
}
