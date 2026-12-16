'use client'
import React from 'react'

import { useTranslation } from '../../../providers/Translation/index.js'
import { Button } from '../../Button/index.js'
import { useModal } from '../../Modal/index.js'
import { useDialogContext } from '../context.js'

export type DialogCancelProps = {
  readonly label?: string
  readonly onClick?: () => void
  readonly ref?: React.RefObject<HTMLButtonElement | null>
}

export const DialogCancel: React.FC<DialogCancelProps> = ({ label, onClick, ref }) => {
  const { slug, isConfirming } = useDialogContext()
  const { closeModal } = useModal()
  const { t } = useTranslation()

  const handleClick = () => {
    if (isConfirming) {
      return
    }
    closeModal(slug)
    onClick?.()
  }

  return (
    <Button
      buttonStyle="secondary"
      disabled={isConfirming}
      extraButtonProps={{ 'data-dialog-action': 'cancel' }}
      id={`${slug}-cancel`}
      margin={false}
      onClick={handleClick}
      ref={ref}
      size="medium"
    >
      {label ?? t('general:cancel')}
    </Button>
  )
}
