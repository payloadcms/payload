import type { Payload } from 'payload'

import React from 'react'

// eslint-disable-next-line payload/no-imports-from-exports-dir -- Server component must reference exports dir for proper client boundary
import { HierarchyButtonClient } from '../../../exports/client/index.js'
import { FolderIcon } from '../../../icons/Folder/index.js'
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
    })
  ) : (
    <FolderIcon size={16} />
  )

  return (
    <HierarchyButtonClient
      fieldName={fieldName}
      hasMany={hasMany}
      hierarchyCollectionSlug={hierarchyCollectionSlug}
      Icon={icon}
    />
  )
}
