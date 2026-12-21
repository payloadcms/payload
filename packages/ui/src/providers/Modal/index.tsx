'use client'

import type { ComponentProps } from 'react'

import { ModalProvider as FacelessModalProvider } from '@faceless-ui/modal'
import React from 'react'

import '../../elements/Modal/index.css'
import { ModalAccessibility } from '../ModalAccessibility/index.js'
import { ModalFocusProvider } from '../ModalFocus/index.js'

export { ModalContainer } from '@faceless-ui/modal'

export type ModalProviderProps = ComponentProps<typeof FacelessModalProvider>

/**
 * Provides shared modal state, background isolation, and focus restoration.
 *
 * With Payload's own class prefix, faceless-ui does not inject its CSS: its rules are unlayered, so
 * `.payload__modal-item { position: absolute }` beat the layered drawer styles. The same rules live
 * in the `payload-default` layer in `elements/Modal/index.css`.
 */
export function ModalProvider({
  children,
  classPrefix = 'payload',
  generateCSS = classPrefix !== 'payload',
  transTime = 0,
  zIndex = 'var(--z-modal)',
  ...props
}: ModalProviderProps) {
  return (
    <FacelessModalProvider
      {...props}
      classPrefix={classPrefix}
      generateCSS={generateCSS}
      transTime={transTime}
      zIndex={zIndex}
    >
      <ModalFocusProvider>
        <ModalAccessibility />
        {children}
      </ModalFocusProvider>
    </FacelessModalProvider>
  )
}
