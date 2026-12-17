'use client'
import type { ComponentProps } from 'react'

import React from 'react'

import { useDialogContext } from '../Dialog/context.js'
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
  bodyPadding?: ComponentProps<typeof DialogBody>['padding']
  cancelLabel?: string
  className?: string
  closeOnEsc?: boolean
  confirmButtonStyle?: ComponentProps<typeof DialogConfirm>['buttonStyle']
  confirmDisabled?: boolean
  confirmingLabel?: string
  confirmLabel?: string
  focusTrapOptions?: ComponentProps<typeof DialogModal>['focusTrapOptions']
  footerStart?: React.ReactNode
  heading: React.ReactNode
  modalSlug: string
  onCancel?: OnCancel
  onConfirm: () => Promise<void> | void
  role?: 'alertdialog' | 'dialog'
  size?: ComponentProps<typeof DialogModal>['size']
}

export function ConfirmationModal(props: ConfirmationModalProps) {
  const {
    'aria-describedby': ariaDescribedBy,
    body,
    bodyPadding,
    cancelLabel,
    className,
    closeOnEsc,
    confirmButtonStyle,
    confirmDisabled,
    confirmingLabel,
    confirmLabel,
    focusTrapOptions,
    footerStart,
    heading,
    modalSlug,
    onCancel,
    onConfirm,
    role,
    size,
  } = props

  const actions = (
    <>
      <DialogCancel label={cancelLabel} onClick={onCancel} />
      <DialogConfirm
        buttonStyle={confirmButtonStyle}
        disabled={confirmDisabled}
        label={confirmLabel}
        loadingLabel={confirmingLabel}
        onClick={onConfirm}
      />
    </>
  )

  return (
    <DialogModal
      aria-describedby={ariaDescribedBy}
      className={className}
      closeOnEsc={closeOnEsc}
      focusTrapOptions={focusTrapOptions}
      role={role}
      size={size}
      slug={modalSlug}
    >
      <DialogHeader showClose title={heading} />
      <DialogBody padding={bodyPadding}>
        <div className="confirmation-modal__body">
          {typeof body === 'string' ? <p>{body}</p> : body}
        </div>
      </DialogBody>
      <DialogFooter wrap={Boolean(footerStart)}>
        {footerStart && <ConfirmationFooterStart>{footerStart}</ConfirmationFooterStart>}
        {footerStart ? (
          <div className="confirmation-modal__footer-actions">{actions}</div>
        ) : (
          actions
        )}
      </DialogFooter>
    </DialogModal>
  )
}

function ConfirmationFooterStart({ children }: { children: React.ReactNode }) {
  const { isConfirming } = useDialogContext()

  return (
    <fieldset className="confirmation-modal__footer-start" disabled={isConfirming}>
      {children}
    </fieldset>
  )
}
