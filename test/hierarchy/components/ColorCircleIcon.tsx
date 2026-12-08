'use client'

import React from 'react'

export type ColorCircleIconProps = {
  color?: string
  sizeVariant?: 'default' | 'small'
}

export const ColorCircleIcon: React.FC<ColorCircleIconProps> = ({
  color = '#888888',
  sizeVariant = 'default',
}) => {
  const size = sizeVariant === 'small' ? 16 : 24
  const center = size / 2

  return (
    <svg
      aria-hidden="true"
      className="color-circle-icon"
      height={size}
      viewBox={`0 0 ${size} ${size}`}
      width={size}
      xmlns="http://www.w3.org/2000/svg"
    >
      <circle cx={center} cy={center} fill={color} r={size === 16 ? 5 : 6} />
    </svg>
  )
}
