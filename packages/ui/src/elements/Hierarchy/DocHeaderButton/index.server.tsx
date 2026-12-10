import type { Payload } from 'payload'

import React from 'react'

// eslint-disable-next-line payload/no-imports-from-exports-dir -- Server component must reference exports dir for proper client boundary
import { HierarchyButtonClient } from '../../../exports/client/index.js'
import { DiagramIcon } from '../../../icons/Diagram/index.js'
import { renderCollectionIcon } from '../../CollectionIcon/index.server.js'

export type HierarchyButtonServerProps = {
  fieldName: string
  hasMany?: boolean
  hierarchyCollectionSlug: string
  payload: Payload
}

export const HierarchyButton: React.FC<HierarchyButtonServerProps> = ({
  fieldName,
  hasMany,
  hierarchyCollectionSlug,
  payload,
}) => {
  const hierarchyCollectionConfig = payload.config.collections.find(
    (c) => c.slug === hierarchyCollectionSlug,
  )
  const icon = hierarchyCollectionConfig?.hierarchy ? (
    renderCollectionIcon({
      collectionConfig: hierarchyCollectionConfig,
      importMap: payload.importMap,
      placement: 'document-header',
    })
  ) : (
    <DiagramIcon size={16} />
  )

  const moveDrawerIcon = hierarchyCollectionConfig?.hierarchy
    ? renderCollectionIcon({
        collectionConfig: hierarchyCollectionConfig,
        importMap: payload.importMap,
        placement: 'move-drawer',
      })
    : undefined

  return (
    <HierarchyButtonClient
      fieldName={fieldName}
      hasMany={hasMany}
      hierarchyCollectionSlug={hierarchyCollectionSlug}
      Icon={icon}
      moveDrawerIcon={moveDrawerIcon}
    />
  )
}
