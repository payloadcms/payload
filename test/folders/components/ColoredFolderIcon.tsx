'use client'

import type { CollectionIconProps } from 'payload'

import { FolderIcon } from '@payloadcms/ui'
import React from 'react'

import './index.css'

const baseClass = 'colored-folder-icon'

export type ColoredFolderIconProps = { color?: string } & CollectionIconProps

export const ColoredFolderIcon: React.FC<ColoredFolderIconProps> = ({
  color,
  placement,
  sizeVariant,
}) => {
  return (
    <span
      className={[baseClass, color ? `${baseClass}--custom-color` : ''].join(' ')}
      data-placement={placement}
      style={{ color }}
    >
      <FolderIcon size={sizeVariant === 'small' ? 16 : 24} />
    </span>
  )
}
