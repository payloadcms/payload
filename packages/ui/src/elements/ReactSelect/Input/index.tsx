'use client'
import type { InputProps } from 'react-select'

import React, { useEffect, useState } from 'react'
import { components as SelectComponents } from 'react-select'

import type { Option } from '../types.js'

export const Input: React.FC<InputProps<Option, any>> = (props) => {
  const [isHydrated, setIsHydrated] = useState(false)
  const [focusedOptionID, setFocusedOptionID] = useState<string>()
  const menuID = props['aria-controls']
  const activeDescendant = props['aria-activedescendant']
  const inputValue = props.selectProps.inputValue

  useEffect(() => {
    setIsHydrated(true)
  }, [])

  useEffect(() => {
    // Safari keeps react-select's live-region workaround; Chrome can use native option focus.
    if (!menuID || activeDescendant !== undefined || !('chrome' in window)) {
      setFocusedOptionID(undefined)
      return
    }

    const menu = document.getElementById(menuID)

    if (!menu) {
      return
    }

    const input = props.id ? document.getElementById(props.id) : null
    const log = input?.closest('.react-select')?.querySelector('[role="log"]')
    const hiddenMessages = new Map<Element, null | string>()
    const updateFocusedOption = () => {
      const option = menu.querySelector<HTMLElement>('.rs__option--is-focused')

      setFocusedOptionID(option?.id || undefined)
      // Keep opening chatter from interrupting native option focus. Search results and
      // selection changes still use the live log, including when there are no options.
      log
        ?.querySelectorAll('[id="aria-focused"], [id="aria-guidance"], [id="aria-results"]')
        .forEach((message) => {
          const shouldHide =
            message.id === 'aria-focused'
              ? Boolean(option)
              : message.id === 'aria-guidance' || (!inputValue && Boolean(option))
          const previousHidden = hiddenMessages.get(message)

          if (shouldHide) {
            if (!hiddenMessages.has(message)) {
              hiddenMessages.set(message, message.getAttribute('aria-hidden'))
            }
            message.setAttribute('aria-hidden', 'true')
          } else if (previousHidden !== undefined) {
            restoreAriaHidden({ element: message, value: previousHidden })
            hiddenMessages.delete(message)
          }
        })
    }
    const observer = new MutationObserver(updateFocusedOption)

    observer.observe(menu, {
      attributeFilter: ['class'],
      childList: true,
      subtree: true,
    })
    if (log) {
      observer.observe(log, { childList: true, subtree: true })
    }
    updateFocusedOption()

    return () => {
      observer.disconnect()
      hiddenMessages.forEach((previousHidden, message) => {
        restoreAriaHidden({ element: message, value: previousHidden })
      })
    }
  }, [activeDescendant, inputValue, menuID, props.id])

  return (
    <SelectComponents.Input
      {...props}
      /**
       * Avoid the server/client ID mismatch only during hydration. Once mounted,
       * assistive technology must be able to follow keyboard option changes.
       */
      aria-activedescendant={
        isHydrated ? (activeDescendant ?? (menuID ? focusedOptionID : undefined)) : undefined
      }
    />
  )
}

function restoreAriaHidden({ element, value }: { element: Element; value: null | string }) {
  if (value === null) {
    element.removeAttribute('aria-hidden')
  } else {
    element.setAttribute('aria-hidden', value)
  }
}
