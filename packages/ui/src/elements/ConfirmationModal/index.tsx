'use client'
import type { ComponentProps } from 'react'

import React from 'react'

import {
  DialogBody,
  DialogCancel,
  DialogConfirm,
  DialogFooter,
  DialogHeader,
  DialogModal,
} from '../Dialog/index.js'
import './index.css'

export type OnCancel = () => void

export type ConfirmationModalProps = {
  'aria-describedby'?: string
  body: React.ReactNode
  cancelButtonRef?: ComponentProps<typeof DialogCancel>['ref']
  cancelLabel?: string
  className?: string
  closeOnEsc?: boolean
  confirmingLabel?: string
  confirmLabel?: string
  heading: React.ReactNode
  modalSlug: string
  onCancel?: OnCancel
  onConfirm: () => Promise<void> | void
  onOpen?: ComponentProps<typeof DialogModal>['onOpen']
  role?: 'alertdialog' | 'dialog'
}

export function ConfirmationModal(props: ConfirmationModalProps) {
  const {
    'aria-describedby': ariaDescribedBy,
    body,
    cancelButtonRef,
    cancelLabel,
    className,
    closeOnEsc,
    confirmingLabel,
    confirmLabel,
    heading,
    modalSlug,
    onCancel,
    onConfirm,
    onOpen,
    role,
  } = props

  return (
    <DialogModal
      aria-describedby={ariaDescribedBy}
      className={className}
      closeOnEsc={closeOnEsc}
      onOpen={onOpen}
      role={role}
      slug={modalSlug}
    >
      <DialogHeader showClose title={heading} />
      <DialogBody>
        <div className="confirmation-modal__body">
          {typeof body === 'string' ? <p>{body}</p> : body}
        </div>
      </DialogBody>
      <DialogFooter>
        <DialogCancel label={cancelLabel} onClick={onCancel} ref={cancelButtonRef} />
        <DialogConfirm label={confirmLabel} loadingLabel={confirmingLabel} onClick={onConfirm} />
      </DialogFooter>
    </DialogModal>
  )
}
