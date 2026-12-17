'use client'
import React from 'react'

const baseClass = 'dialog'

export type DialogFooterProps = {
  readonly children?: React.ReactNode
  readonly wrap?: boolean
}

export const DialogFooter: React.FC<DialogFooterProps> = ({ children, wrap = false }) => {
  if (!children) {
    return null
  }

  return (
    <div
      className={[`${baseClass}__footer`, wrap && `${baseClass}__footer--wrap`]
        .filter(Boolean)
        .join(' ')}
    >
      {children}
    </div>
  )
}
