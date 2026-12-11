'use client'

import type { ComponentProps } from 'react'

import { Modal as FacelessModal, useModal } from '@faceless-ui/modal'
import React, { useEffect, useLayoutEffect, useMemo, useRef } from 'react'

import { useModalFocus } from '../../providers/ModalFocus/index.js'
import {
  getDeepestActiveElement,
  getRootNode,
  isWithinInertTree,
} from '../../utilities/shadowDom.js'
import './index.css'

export { useModal } from '@faceless-ui/modal'

/** Consumes `inert` as provider background isolation (default true), leaving the dialog itself interactive. */
export const Modal: React.FC<ComponentProps<typeof FacelessModal>> = ({
  inert = true,
  ...props
}) => {
  const {
    id,
    slug,
    'aria-label': ariaLabel,
    'aria-labelledby': ariaLabelledBy,
    focusTrapOptions,
    trapFocus = true,
  } = props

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
  const options = useMemo(
    () => ({
      escapeDeactivates: false,
      initialFocus: () => {
        const root = getRootNode({ element: containerRef.current })
        const modal = root.getElementById(modalID)
        const activeElement = getDeepestActiveElement({ root })

        if (
          activeElement instanceof HTMLElement &&
          activeElement !== modal &&
          modal?.contains(activeElement)
        ) {
          return activeElement
        }

        const heading = modal?.querySelector<HTMLElement>('h1, h2, h3, h4, h5, h6')

        if (heading) {
          heading.tabIndex = -1
        }
        return heading ?? modal
      },
      setReturnFocus: (opener: HTMLElement) =>
        (popupFocusTargetsRef.current.length ? popupFocusTargetsRef.current : [opener]).find(
          (element) =>
            element?.isConnected &&
            element !== document.body &&
            element !== document.documentElement &&
            !isWithinInertTree({ element }) &&
            !element.matches(':disabled') &&
            element.getClientRects().length > 0 &&
            getComputedStyle(element).visibility !== 'hidden',
        ) ?? false,
      ...focusTrapOptions,
    }),
    [containerRef, modalID, focusTrapOptions],
  )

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
          trapFocus &&
          focusTrapOptions?.initialFocus === undefined &&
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
  }, [
    containerRef,
    isOpen,
    modalID,
    slug,
    ariaLabel,
    ariaLabelledBy,
    trapFocus,
    focusTrapOptions?.initialFocus,
  ])

  return (
    <FacelessModal
      // Faceless retains its trap after trapFocus changes; recreate it to release the old trap.
      key={trapFocus ? 'trapped' : 'untrapped'}
      {...props}
      aria-modal={props['aria-modal'] ?? inert}
      data-payload-modal-inert={inert}
      data-payload-modal-slug={slug}
      focusTrapOptions={options}
      id={modalID}
      tabIndex={-1}
      trapFocus={trapFocus}
    />
  )
}
