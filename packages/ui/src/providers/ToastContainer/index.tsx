'use client'
import type { ClientConfig } from 'payload'

import { useModal } from '@faceless-ui/modal'
import { computeAccessibleName, isInaccessible } from 'dom-accessibility-api'
import React, { useCallback, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Toaster } from 'sonner'

import { CheckIcon } from '../../icons/Check/index.js'
import { InfoIcon } from '../../icons/Info/index.js'
import { WarningIcon } from '../../icons/Warning/index.js'
import { XIcon } from '../../icons/X/index.js'
import { getActiveModal } from '../../utilities/getActiveModal.js'
import './index.css'

export const ToastContainer: React.FC<{
  config: ClientConfig
}> = ({ config }) => {
  const { admin: { toast: { duration, expand, limit, position } = {} } = {} } = config

  const { modalState } = useModal()
  const portalContainerRef = useRef<HTMLDivElement | null>(null)
  const announcedMessagesRef = useRef(new WeakMap<HTMLElement, string>())
  const [portalContainer, setPortalContainer] = useState<HTMLDivElement | null>(null)
  const setToasterRef = useCallback((element: HTMLElement | null) => {
    if (element && 'ariaNotify' in document && typeof document.ariaNotify === 'function') {
      element.setAttribute('aria-live', 'off')
    }
  }, [])
  const setCloseIconRef = useCallback((element: HTMLSpanElement | null) => {
    element?.closest('[data-close-button]')?.setAttribute('aria-live', 'off')
  }, [])

  useLayoutEffect(() => {
    if (
      !portalContainer ||
      !('ariaNotify' in document) ||
      typeof document.ariaNotify !== 'function'
    ) {
      return
    }

    let timer: ReturnType<typeof setTimeout>
    let maximumWaitTimer: ReturnType<typeof setTimeout> | undefined
    const announceMessages = () => {
      // Sonner renders newest first; announce a burst in the order it was created.
      const notifications = Array.from(
        portalContainer.querySelectorAll<HTMLElement>('[data-sonner-toast]'),
      ).reverse()

      for (const notification of notifications) {
        if (notification.dataset.removed === 'true' || isInaccessible(notification)) {
          continue
        }

        const message = getAnnouncementText({ node: notification }).replace(/\s+/g, ' ').trim()

        if (
          message &&
          announcedMessagesRef.current.get(notification) !== message &&
          'ariaNotify' in document &&
          typeof document.ariaNotify === 'function'
        ) {
          document.ariaNotify(message, { priority: 'normal' })
          announcedMessagesRef.current.set(notification, message)
        }
      }
    }
    const flushAnnouncements = () => {
      clearTimeout(timer)
      clearTimeout(maximumWaitTimer)
      maximumWaitTimer = undefined
      announceMessages()
    }
    const scheduleAnnouncement = () => {
      clearTimeout(timer)
      // Let confirmation dismissal and route focus settle before announcing.
      timer = setTimeout(flushAnnouncements, 200)
      // Continuous upload progress must not postpone unrelated confirmations indefinitely.
      maximumWaitTimer ??= setTimeout(flushAnnouncements, 1000)
    }
    const observer = new MutationObserver(scheduleAnnouncement)

    observer.observe(portalContainer, { characterData: true, childList: true, subtree: true })
    scheduleAnnouncement()

    return () => {
      clearTimeout(timer)
      clearTimeout(maximumWaitTimer)
      observer.disconnect()
    }
  }, [portalContainer])

  useLayoutEffect(() => {
    const container = portalContainerRef.current ?? document.createElement('div')

    portalContainerRef.current = container

    document.body.appendChild(container)
    setPortalContainer(container)
    return () => container.remove()
  }, [])

  useLayoutEffect(() => {
    if (!portalContainer) {
      return
    }
    const updateContainer = () => {
      const activeModal = getActiveModal({ modalState })
      const destination = activeModal ?? document.body

      // Move the portal host, preserving Sonner's mounted state and pending notifications.
      if (portalContainer.parentElement !== destination) {
        destination.appendChild(portalContainer)
      }
    }

    updateContainer()
    const observer = new MutationObserver(updateContainer)

    observer.observe(document.body, {
      attributeFilter: ['data-payload-modal-inert', 'open'],
      attributes: true,
      childList: true,
      subtree: true,
    })
    return () => observer.disconnect()
  }, [modalState, portalContainer])

  if (!portalContainer) {
    return null
  }

  return createPortal(
    <Toaster
      className="payload-toast-container"
      closeButton
      // @ts-expect-error - Sonner's `dir` prop is typed as `Direction`, but passing "undefined" opts out of RTL/LTR handling
      dir="undefined"
      duration={duration ?? 6000}
      expand={expand ?? false}
      gap={8}
      icons={{
        close: (
          <span aria-hidden="true" ref={setCloseIconRef} style={{ display: 'contents' }}>
            <XIcon size={24} />
          </span>
        ),
        error: <WarningIcon />,
        info: <InfoIcon />,
        success: <CheckIcon size={24} />,
        warning: <WarningIcon />,
      }}
      offset={{
        bottom: 'var(--spacer-6)',
        right: 'var(--spacer-6)',
      }}
      position={position ?? 'bottom-right'}
      ref={setToasterRef}
      style={{
        width: '280px',
      }}
      theme="dark"
      toastOptions={{
        classNames: {
          actionButton: 'payload-toast-action-button',
          cancelButton: 'payload-toast-cancel-button',
          closeButton: 'payload-toast-close-button',
          content: 'toast-content',
          error: 'toast-error',
          icon: 'toast-icon',
          info: 'toast-info',
          loading: 'toast-loading',
          success: 'toast-success',
          title: 'toast-title',
          toast: 'payload-toast-item',
          warning: 'toast-warning',
        },
        unstyled: true,
      }}
      visibleToasts={limit ?? 5}
    />,
    portalContainer,
  )
}

function getAnnouncementText({ node }: { node: Node }): string {
  if (node.nodeType === Node.TEXT_NODE) {
    return node.textContent || ''
  }

  if (!(node instanceof HTMLElement || node instanceof SVGElement)) {
    return ''
  }

  if (node.matches('[data-close-button], [hidden], [aria-hidden="true"], script, style')) {
    return ''
  }

  if (node.matches('button, a, img, svg, input, [aria-label], [aria-labelledby]')) {
    const name = computeAccessibleName(node)

    if (name) {
      return name
    }
  }

  return Array.from(node.childNodes)
    .map((child) => getAnnouncementText({ node: child }))
    .join(' ')
}
