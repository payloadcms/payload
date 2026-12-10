import type { CollectionIconProps, ImportMap, SanitizedCollectionConfig } from 'payload'

import React from 'react'

import { DocumentIcon } from '../../icons/Document/index.js'
import { MediaIcon } from '../../icons/Media/index.js'
import { RenderServerComponent } from '../RenderServerComponent/index.js'

export function renderCollectionIcon({
  collectionConfig,
  importMap,
  sizeVariant = 'default',
}: {
  collectionConfig: SanitizedCollectionConfig
  importMap: ImportMap
  sizeVariant?: CollectionIconProps['sizeVariant']
}): React.ReactNode {
  const customIcon = RenderServerComponent({
    clientProps: { sizeVariant } satisfies CollectionIconProps,
    Component: collectionConfig.admin.components?.Icon,
    importMap,
  })
  const DefaultIcon = collectionConfig.upload ? MediaIcon : DocumentIcon

  return customIcon ?? <DefaultIcon size={sizeVariant === 'small' ? 16 : 24} />
}
