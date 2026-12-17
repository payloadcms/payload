'use client'
import React from 'react'

const baseClass = 'dialog'

export type DialogBodyProps = {
  readonly children?: React.ReactNode
  readonly padding?: 'default' | 'full'
}

export const DialogBody: React.FC<DialogBodyProps> = ({ children, padding = 'default' }) => {
  return (
    <div
      className={[`${baseClass}__body`, padding === 'full' && `${baseClass}__body--padding-full`]
        .filter(Boolean)
        .join(' ')}
    >
      {children}
    </div>
  )
}
