'use client'
import type { ComponentProps } from 'react'

import React from 'react'

import { useTranslation } from '../../../providers/Translation/index.js'
import { Button } from '../../Button/index.js'
import { useModal } from '../../Modal/index.js'
import { useDialogContext } from '../context.js'

export type DialogConfirmProps = {
  readonly buttonStyle?: ComponentProps<typeof Button>['buttonStyle']
  readonly disabled?: boolean
  readonly label?: string
  readonly loadingLabel?: string
  readonly onClick: () => boolean | Promise<boolean | void> | void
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
    if (isConfirming || disabled) {
      return
    }
    setConfirming(true)
    try {
      if ((await onClick()) !== false) {
        closeModal(slug)
      }
    } finally {
      setConfirming(false)
    }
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
