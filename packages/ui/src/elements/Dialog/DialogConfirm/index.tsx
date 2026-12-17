'use client'
import React from 'react'

import type { Props as ButtonProps } from '../../Button/types.js'

import { useTranslation } from '../../../providers/Translation/index.js'
import { Button } from '../../Button/index.js'
import { useModal } from '../../Modal/index.js'
import { useDialogContext } from '../context.js'

export type DialogConfirmProps = {
  readonly buttonStyle?: ButtonProps['buttonStyle']
  readonly disabled?: boolean
  readonly label?: string
  readonly loadingLabel?: string
  readonly onClick: () => Promise<void> | void
}

export const DialogConfirm: React.FC<DialogConfirmProps> = ({
  buttonStyle,
  disabled,
  label,
  loadingLabel,
  onClick,
}) => {
  const { slug, isConfirming, setConfirming } = useDialogContext()
  const { closeModal } = useModal()
  const { t } = useTranslation()

  const handleClick = async () => {
    if (disabled || isConfirming) {
      return
    }
    setConfirming(true)
    await onClick()
    setConfirming(false)
    closeModal(slug)
  }

  const resolvedLabel = label ?? t('general:confirm')

  return (
    <Button
      buttonStyle={buttonStyle}
      disabled={disabled || isConfirming}
      extraButtonProps={{ 'data-dialog-action': 'confirm' }}
      id={`${slug}-confirm`}
      margin={false}
      onClick={handleClick}
      size="medium"
    >
      {isConfirming && loadingLabel ? loadingLabel : resolvedLabel}
    </Button>
  )
}
