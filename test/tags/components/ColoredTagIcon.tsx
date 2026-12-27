'use client'

import { TagIcon } from '@payloadcms/ui'
import React from 'react'

import './index.css'

const baseClass = 'colored-tag-icon'

export type ColoredTagIconProps = {
  color?: string
  size?: 16 | 24
}

export const ColoredTagIcon: React.FC<ColoredTagIconProps> = ({ color, size = 24 }) => {
  return (
    <span
      className={[baseClass, color ? `${baseClass}--custom-color` : ''].join(' ')}
      style={{ color }}
    >
      <TagIcon size={size} />
    </span>
  )
}
