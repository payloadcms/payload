'use client'

import { DocumentIcon } from '@payloadcms/ui'
import React from 'react'

import './DeletionPageIcon.css'

export const DeletionPageIcon: React.FC<{ size?: 16 | 24; sizeVariant?: 'default' | 'small' }> = ({
  size,
  sizeVariant,
}) => (
  <span className="deletion-page-icon">
    <DocumentIcon size={size ?? (sizeVariant === 'small' ? 16 : 24)} />
  </span>
)
