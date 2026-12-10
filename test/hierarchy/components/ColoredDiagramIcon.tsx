'use client'

import type { CollectionIconProps } from 'payload'

import { DiagramIcon } from '@payloadcms/ui'
import React from 'react'

type ColoredDiagramIconProps = {
  color?: string
} & Partial<CollectionIconProps>

export const ColoredDiagramIcon: React.FC<ColoredDiagramIconProps> = ({
  color = '#888888',
  placement,
  sizeVariant = 'default',
}) => (
  <span
    className="colored-diagram-icon"
    data-placement={placement}
    style={{ color, display: 'inline-flex' }}
  >
    <DiagramIcon size={sizeVariant === 'small' ? 16 : 24} />
  </span>
)
