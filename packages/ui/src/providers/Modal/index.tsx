'use client'

import type { ComponentProps } from 'react'

import { ModalProvider as FacelessModalProvider } from '@faceless-ui/modal'
import React from 'react'

import { ModalFocusProvider } from '../ModalFocus/index.js'

export { ModalContainer } from '@faceless-ui/modal'

export type ModalProviderProps = ComponentProps<typeof FacelessModalProvider>

/** Provides shared modal state and popup focus restoration; dialogs isolate the background natively. */
export function ModalProvider({
  children,
  classPrefix = 'payload',
  transTime = 0,
  zIndex = 'var(--z-modal)',
  ...props
}: ModalProviderProps) {
  return (
    <FacelessModalProvider
      {...props}
      classPrefix={classPrefix}
      transTime={transTime}
      zIndex={zIndex}
    >
      <ModalFocusProvider>{children}</ModalFocusProvider>
    </FacelessModalProvider>
  )
}
