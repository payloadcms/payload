'use client'

import React from 'react'

export type ColorCircleIconProps = {
  color?: string
  size?: 16 | 24
}

export const ColorCircleIcon: React.FC<ColorCircleIconProps> = ({
  color = '#888888',
  size = 24,
}) => {
  return (
    <svg
      aria-hidden="true"
      className="color-circle-icon"
      height={size}
      viewBox="0 0 24 24"
      width={size}
      xmlns="http://www.w3.org/2000/svg"
    >
      <circle cx="12" cy="12" fill={color} r="8" />
    </svg>
  )
}
