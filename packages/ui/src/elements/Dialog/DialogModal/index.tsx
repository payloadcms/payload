'use client'
import type { ComponentProps } from 'react'

import React, { createContext, use, useState } from 'react'

import { drawerZBase, useDrawerDepth } from '../../Drawer/index.js'
import { Modal } from '../../Modal/index.js'
import { DialogContext } from '../context.js'
import '../index.css'

const baseClass = 'dialog'

export type DialogSize = 'large' | 'medium' | 'small'

export type DialogModalProps = {
  readonly 'aria-describedby'?: string
  readonly children?: React.ReactNode
  readonly className?: string
  readonly closeOnBlur?: boolean
  readonly closeOnEsc?: boolean
  readonly onOpen?: ComponentProps<typeof Modal>['onOpen']
  readonly role?: 'alertdialog' | 'dialog'
  readonly size?: DialogSize
  readonly slug: string
}

export const DialogModal: React.FC<DialogModalProps> = ({
  slug,
  'aria-describedby': ariaDescribedBy,
  children,
  className,
  closeOnBlur = false,
  closeOnEsc = true,
  onOpen,
  role,
  size = 'small',
}) => {
  const [isConfirming, setConfirming] = useState(false)
  const drawerDepth = useDrawerDepth()
  const dialogDepth = useDialogDepth()

  return (
    <DialogDepthProvider>
      <DialogContext value={{ slug, isConfirming, setConfirming }}>
        <Modal
          aria-describedby={ariaDescribedBy}
          closeOnBlur={closeOnBlur}
          onCancel={(event) => {
            if (!closeOnEsc) {
              event.preventDefault()
            }
          }}
          onOpen={onOpen}
          role={role}
          slug={slug}
          style={{ zIndex: drawerZBase + drawerDepth + dialogDepth + 1 }}
        >
          <div
            className={[baseClass, `${baseClass}--${size}`, className].filter(Boolean).join(' ')}
            role="document"
          >
            {children}
          </div>
        </Modal>
      </DialogContext>
    </DialogDepthProvider>
  )
}

export const DialogDepthContext = createContext(0)

export const useDialogDepth = (): number => use(DialogDepthContext)

export const DialogDepthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const parentDepth = useDialogDepth()
  const depth = parentDepth + 1

  return <DialogDepthContext value={depth}>{children}</DialogDepthContext>
}
