import type { Payload } from 'payload'

import React from 'react'

// eslint-disable-next-line payload/no-imports-from-exports-dir -- Server component must reference exports dir for proper client boundary
import { HierarchyButtonClient } from '../../../exports/client/index.js'
import { FolderIcon } from '../../../icons/Folder/index.js'
import { RenderServerComponent } from '../../RenderServerComponent/index.js'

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
  const hierarchyConfig =
    hierarchyCollectionConfig?.hierarchy && typeof hierarchyCollectionConfig.hierarchy === 'object'
      ? hierarchyCollectionConfig.hierarchy
      : undefined
  const IconComponent = hierarchyConfig?.admin.components.Icon

  const fallbackIcon = <FolderIcon size={16} />
  let pickerIcon: React.ReactNode = fallbackIcon
  let buttonIcon: React.ReactNode = fallbackIcon

  if (IconComponent && IconComponent !== '@payloadcms/ui#FolderIcon') {
    pickerIcon = RenderServerComponent({
      Component: IconComponent,
      importMap: payload.importMap,
      key: `hierarchy-icon-${hierarchyCollectionSlug}`,
    })
    buttonIcon = RenderServerComponent({
      clientProps: { size: 16 },
      Component: IconComponent,
      importMap: payload.importMap,
      key: `hierarchy-button-icon-${hierarchyCollectionSlug}`,
    })
  }

  return (
    <HierarchyButtonClient
      buttonIcon={buttonIcon}
      fieldName={fieldName}
      hasMany={hasMany}
      hierarchyCollectionSlug={hierarchyCollectionSlug}
      Icon={pickerIcon}
    />
  )
}
