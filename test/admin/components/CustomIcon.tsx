'use client'

import type { CollectionIconProps } from 'payload'

import React from 'react'

export const CustomIcon: React.FC<CollectionIconProps> = ({ sizeVariant }) => {
  const size = sizeVariant === 'small' ? 16 : 24

  return (
    <svg
      data-testid="custom-collection-icon"
      height={size}
      viewBox="0 0 20 20"
      width={size}
      xmlns="http://www.w3.org/2000/svg"
    >
      <path
        d="M10 2L12.5 7.5L18 8.5L14 12.5L15 18L10 15L5 18L6 12.5L2 8.5L7.5 7.5L10 2Z"
        fill="currentColor"
      />
    </svg>
  )
}
