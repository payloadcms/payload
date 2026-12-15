'use client'

import type { CollectionIconProps } from 'payload'

import React, { createContext, use } from 'react'

import { DiagramIcon } from '../../icons/Diagram/index.js'
import { DocumentIcon } from '../../icons/Document/index.js'
import { FolderIcon } from '../../icons/Folder/index.js'
import { MediaIcon } from '../../icons/Media/index.js'
import { TagIcon } from '../../icons/Tag/index.js'
import { useConfig } from '../../providers/Config/index.js'
import './index.css'

const builtInIcons = {
  '@payloadcms/ui#DiagramIcon': DiagramIcon,
  '@payloadcms/ui#FolderIcon': FolderIcon,
  '@payloadcms/ui#TagIcon': TagIcon,
}

export type IconVariants = { default: React.ReactNode; small?: React.ReactNode }
export type CollectionIcons = Map<string, IconVariants | keyof typeof builtInIcons>

const CollectionIconContext = createContext<CollectionIcons>(new Map())

export function CollectionIconProvider({
  children,
  icons,
}: {
  children: React.ReactNode
  icons: CollectionIcons
}) {
  return <CollectionIconContext value={icons}>{children}</CollectionIconContext>
}

type Props = {
  collectionSlug: string
  placement:
    | 'document-header'
    | 'grid-card'
    | 'hierarchy-field'
    | 'move-drawer'
    | 'sidebar-tab'
    | 'sidebar-tree'
    | 'table-cell'
  sizeVariant?: CollectionIconProps['sizeVariant']
}

export function CollectionIcon({ collectionSlug, placement, sizeVariant = 'default' }: Props) {
  const icon = use(CollectionIconContext).get(collectionSlug)
  const { getEntityConfig } = useConfig()
  const DefaultIcon =
    typeof icon === 'string'
      ? builtInIcons[icon]
      : getEntityConfig({ collectionSlug })?.upload
        ? MediaIcon
        : DocumentIcon
  const customIcon = typeof icon === 'object' ? (icon[sizeVariant] ?? icon.default) : null

  return (
    <span
      aria-hidden="true"
      className="collection-icon"
      data-collection={collectionSlug}
      data-placement={placement}
    >
      {customIcon ?? <DefaultIcon size={sizeVariant === 'small' ? 16 : 24} />}
    </span>
  )
}
