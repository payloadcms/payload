'use client'

import { DiagramIcon } from '@payloadcms/ui'
import React from 'react'

type ColoredDiagramIconProps = {
  color?: string
  sizeVariant?: 'default' | 'small'
}

export const ColoredDiagramIcon: React.FC<ColoredDiagramIconProps> = ({
  color = '#888888',
  sizeVariant = 'default',
}) => (
  <span className="colored-diagram-icon" style={{ color, display: 'inline-flex' }}>
    <DiagramIcon size={sizeVariant === 'small' ? 16 : 24} />
  </span>
)
