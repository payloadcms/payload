'use client'
import type { ComponentProps } from 'react'

import React from 'react'

import { useEditDepth } from '../../providers/EditDepth/index.js'
import { Modal } from '../Modal/index.js'

export function FullscreenModal(props: ComponentProps<typeof Modal>) {
  const currentDepth = useEditDepth()

  return (
    <Modal
      // Fixes https://github.com/payloadcms/payload/issues/13778
      closeOnBlur={false}
      {...props}
      style={{
        ...(props.style || {}),
        zIndex: `calc(100 + ${currentDepth || 0} + 1)`,
      }}
    />
  )
}
