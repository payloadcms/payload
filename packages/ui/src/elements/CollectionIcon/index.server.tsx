import type { CollectionIconProps, ImportMap, SanitizedCollectionConfig } from 'payload'

import React from 'react'

import { DocumentIcon } from '../../icons/Document/index.js'
import { MediaIcon } from '../../icons/Media/index.js'
import { RenderServerComponent } from '../RenderServerComponent/index.js'

export function renderCollectionIcon({
  collectionConfig,
  importMap,
  placement,
  sizeVariant = 'default',
}: {
  collectionConfig: SanitizedCollectionConfig
  importMap: ImportMap
  placement: NonNullable<CollectionIconProps['placement']>
  sizeVariant?: CollectionIconProps['sizeVariant']
}): React.ReactNode {
  const size = sizeVariant === 'small' ? 16 : 24
  const customIcon = RenderServerComponent({
    clientProps: { placement, size, sizeVariant },
    Component: collectionConfig.admin.components?.Icon,
    importMap,
  })
  const DefaultIcon = collectionConfig.upload ? MediaIcon : DocumentIcon

  return customIcon ?? <DefaultIcon size={size} />
}
