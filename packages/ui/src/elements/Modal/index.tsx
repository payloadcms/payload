'use client'

import type { ComponentProps } from 'react'

import { Modal as FacelessModal, useModal } from '@faceless-ui/modal'
import React, { useEffect, useLayoutEffect, useRef } from 'react'

import { useModalFocus } from '../../providers/ModalFocus/index.js'
import {
  getDeepestActiveElement,
  getRootNode,
  isWithinInertTree,
} from '../../utilities/shadowDom.js'
import './index.css'

export { useModal } from '@faceless-ui/modal'

export const Modal: React.FC<ComponentProps<typeof FacelessModal>> = (props) => {
  const { id, slug, 'aria-label': ariaLabel, 'aria-labelledby': ariaLabelledBy, onClose } = props
  const modalID = id || slug
  const { containerRef, modalState } = useModal()
  const isOpen = Boolean(modalState[slug]?.isOpen)
  const popupFocusTargetsRef = useRef<readonly HTMLElement[]>([])
  const { getReturnFocusTargets } = useModalFocus()

  useLayoutEffect(() => {
    if (isOpen) {
      // Freeze each modal's targets before focus moves into it or a nested modal.
      popupFocusTargetsRef.current = getReturnFocusTargets()
    }
  }, [getReturnFocusTargets, isOpen])

  useEffect(() => {
    if (!isOpen || ariaLabel || ariaLabelledBy) {
      return
    }

    let hasResolvedInitialFocus = false
    const root = getRootNode({ element: containerRef.current })

    const updateTitle = () => {
      const modal = root.getElementById(modalID)
      const heading = modal?.querySelector<HTMLElement>('h1, h2, h3, h4, h5, h6')

      if (modal && heading) {
        if (!heading.id) {
          heading.id = `modal-title-${slug}`
        }
        modal.setAttribute('aria-labelledby', heading.id)
        modal.removeAttribute('aria-label')
        // A later mutation must not restart initial focus after the user has entered the dialog.
        const shouldResolveInitialFocus = !hasResolvedInitialFocus
        hasResolvedInitialFocus = true

        if (
          shouldResolveInitialFocus &&
          !isWithinInertTree({ element: modal }) &&
          (getDeepestActiveElement({ root }) === modal ||
            getDeepestActiveElement({ root }) === modal.ownerDocument.body)
        ) {
          heading.tabIndex = -1
          heading.focus({ preventScroll: true })
        }
      }
    }

    updateTitle()
    const observer = new MutationObserver(updateTitle)
    observer.observe(root instanceof Document ? root.body : root, {
      childList: true,
      subtree: true,
    })
    return () => observer.disconnect()
  }, [containerRef, isOpen, modalID, slug, ariaLabel, ariaLabelledBy])

  const restoreFocusToModalOpener: ComponentProps<typeof FacelessModal>['onClose'] = (event) => {
    // Native return focus cannot restore a popup control that was hidden or removed.
    const target = popupFocusTargetsRef.current.find(
      (element) =>
        element.isConnected &&
        !isWithinInertTree({ element }) &&
        !element.matches(':disabled') &&
        element.getClientRects().length > 0 &&
        getComputedStyle(element).visibility !== 'hidden',
    )

    target?.focus({ preventScroll: true })
    onClose?.(event)
  }

  return (
    <FacelessModal
      {...props}
      data-payload-modal-slug={slug}
      id={modalID}
      onClose={restoreFocusToModalOpener}
    />
  )
}
