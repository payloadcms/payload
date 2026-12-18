'use client'
import type { AriaAttributes, AriaRole, CSSProperties } from 'react'

export * as PopupList from './PopupButtonList/index.js'

import React, {
  createContext,
  use,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'

import { useEffectEvent } from '../../hooks/useEffectEvent.js'
import { useModalFocus } from '../../providers/ModalFocus/index.js'
import { ThemeProvider } from '../../providers/Theme/index.js'
import { isComposedDescendant } from '../../utilities/shadowDom.js'
import './index.css'
import { PopupScrollArea } from './PopupScrollArea.js'
import { type PopupButtonRenderProps, PopupTrigger } from './PopupTrigger/index.js'
import { createSubmenuScope, type SubmenuScope } from './SubmenuScope.js'
import { useSubmenuPointerIntent } from './useSubmenuPointerIntent.js'

const baseClass = 'popup'

type PopupContextValue = {
  closePopupChain: (options?: { restoreFocus?: boolean }) => void
  popupRef: React.RefObject<HTMLDivElement | null>
  popupRole?: AriaRole
  submenuScope: SubmenuScope
}

const PopupContext = createContext<null | PopupContextValue>(null)

/**
 * Selector for all elements the browser considers tabbable.
 */
const TABBABLE_SELECTOR = [
  'a[href]',
  'button:not(:disabled)',
  'input:not(:disabled):not([type="hidden"])',
  'select:not(:disabled)',
  'textarea:not(:disabled)',
  '[tabindex]',
  '[contenteditable]:not([contenteditable="false"])',
  'audio[controls]',
  'video[controls]',
  'summary',
]
  .map((s) => `${s}:not([tabindex="-1"])`)
  .join(', ')

const MENU_ITEM_SELECTOR = '[role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"]'
const POPUP_CONTENT_SELECTOR = `.${baseClass}__content, .${baseClass}__hidden-content`

const getMenuItems = (popup: HTMLElement): HTMLElement[] =>
  Array.from(popup.querySelectorAll<HTMLElement>(MENU_ITEM_SELECTOR)).filter(
    (item) => item.closest(POPUP_CONTENT_SELECTOR) === popup,
  )

function shouldCloseOnClick({ event, popup }: { event: MouseEvent; popup: HTMLElement | null }) {
  const path = event
    .composedPath()
    .filter((target): target is Element => (target as Node).nodeType === Node.ELEMENT_NODE)
  const popupIndex = popup ? path.indexOf(popup) : -1

  if (popupIndex < 0 || path.some((target) => target.hasAttribute('data-popup-prevent-close'))) {
    return false
  }

  const contentPath = path.slice(0, popupIndex)
  const actionable = contentPath.find((target) =>
    target.matches('button, a[href], [role="button"], [role="menuitem"]'),
  )

  // A nested popup or trigger handles its own activation.
  const isNestedInteraction = contentPath.some(
    (target) =>
      target.matches(POPUP_CONTENT_SELECTOR) ||
      target.classList.contains(`${baseClass}__trigger-wrap`),
  )

  return Boolean(actionable) && !isNestedInteraction
}

export type PopupProps = {
  backgroundColor?: CSSProperties['backgroundColor']
  boundingRef?: React.RefObject<HTMLElement>
  button?: React.ReactNode
  buttonAriaLabel?: string
  buttonClassName?: string
  buttonSize?: 'large' | 'medium'
  buttonType?: 'custom' | 'default'
  caret?: boolean
  children?: React.ReactNode
  className?: string
  disabled?: boolean
  forceOpen?: boolean
  /**
   * Preferred horizontal alignment of the popup, if there is enough space available.
   * Nested menu popups use 'left' and 'right' as their preferred side instead.
   * When omitted, nested menu popups prefer the right side.
   *
   * @default 'left'
   */
  horizontalAlign?: 'center' | 'left' | 'right'
  hoverSubmenu?: boolean
  id?: string
  initActive?: boolean
  noBackground?: boolean
  onToggleClose?: () => void
  onToggleOpen?: (active: boolean) => void
  popupAriaLabel?: string
  popupType?: AriaAttributes['aria-haspopup']
  portalClassName?: string
  render?: (args: { close: () => void }) => React.ReactNode
  /**
   * Render prop for custom trigger button. Receives onClick/onKeyDown/aria props.
   * When provided, `button` and `buttonType` are ignored.
   */
  renderButton?: (props: PopupButtonRenderProps) => React.ReactNode
  /** Show hover-scroll chevrons at edges with more menu items. */
  scrollArrows?: boolean
  /** Fixed content above the menu items when using scrollArrows. Its first control receives focus on open. */
  scrollHeader?: React.ReactNode
  showOnHover?: boolean
  /**
   * By default, the scrollbar is hidden. If you want to show it, set this to true.
   * In both cases, the container is still scrollable.
   *
   * @default false
   */
  showScrollbar?: boolean
  /**
   * Position the popup to the side of the trigger instead of above/below.
   * The popup's top edge aligns with the trigger's top edge (with viewport clamping).
   * Automatically flips to the opposite side if there is not enough space.
   * When set, `verticalAlign`, `horizontalAlign`, and the caret are ignored.
   */
  side?: 'left' | 'right'
  size?: 'fit-content' | 'large' | 'small'
  /**
   * Theme for the popup content. Defaults to 'dark'.
   * Set to 'auto' to inherit the current theme.
   *
   * @default 'dark'
   */
  theme?: 'auto' | 'dark' | 'light'
  /**
   * Preferred vertical alignment of the popup (position below or above the trigger),
   * if there is enough space available.
   *
   * If the popup is too close to the edge of the viewport, it will flip to the opposite side
   * regardless of the preferred vertical alignment.
   *
   * @default 'bottom'
   */
  verticalAlign?: 'bottom' | 'top'
}

/**
 * Component that renders a popup, as well as a button that triggers the popup.
 *
 * The popup is rendered next to its trigger in the DOM and positioned above / below it,
 * depending on the verticalAlign prop and the space available.
 */
export const Popup: React.FC<PopupProps> = (props) => {
  const {
    id,
    button,
    buttonAriaLabel,
    buttonClassName,
    buttonSize,
    buttonType = 'default',
    caret = true,
    children,
    className,
    disabled,
    forceOpen,
    horizontalAlign: horizontalAlignProp,
    hoverSubmenu = false,
    initActive = false,
    noBackground,
    onToggleClose,
    onToggleOpen,
    popupAriaLabel,
    popupType,
    portalClassName,
    render,
    renderButton,
    scrollArrows = false,
    scrollHeader,
    showOnHover = false,
    showScrollbar = false,
    side,
    size = 'fit-content',
    theme = 'dark',
    verticalAlign = 'bottom',
  } = props

  const popupRef = useRef<HTMLDivElement>(null)
  const containerRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLDivElement>(null)
  const scrollBounds = useRef({ available: 0, growth: 0, limit: 0 })
  const { registerPopup } = useModalFocus()
  const getTrigger = useCallback(
    () => triggerRef.current?.querySelector<HTMLElement>('button, [tabindex="0"]') ?? null,
    [],
  )

  useLayoutEffect(() => {
    const container = containerRef.current

    if (container) {
      return registerPopup({ container, getTrigger })
    }
  }, [getTrigger, registerPopup])
  const generatedContentId = useId()
  const contentId = `${id || generatedContentId}-content`

  /**
   * Keeps track of whether the popup was opened via keyboard.
   * This is used to determine whether to autofocus the first element in the popup.
   * If the popup was opened via mouse, we do not want to autofocus the first element.
   */
  const openedViaKeyboardRef = useRef(false)

  const parentPopup = use(PopupContext)
  const popupRole = (popupType === true ? 'menu' : popupType || undefined) as AriaRole | undefined
  const submenuScope = useState(() => createSubmenuScope())[0]
  const isSubmenu = parentPopup?.popupRole === 'menu' && popupRole === 'menu'
  const horizontalAlign = horizontalAlignProp ?? 'left'
  const resolvedSide =
    side ?? (isSubmenu ? (horizontalAlignProp === 'left' ? 'left' : 'right') : undefined)

  const [active, setActiveInternal] = useState(initActive)
  const [isOnTop, setIsOnTop] = useState(verticalAlign === 'top')

  const setActive = useCallback(
    (isActive: boolean, viaKeyboard = false, coordinateParent = true) => {
      if (isActive) {
        openedViaKeyboardRef.current = viaKeyboard
        if (coordinateParent && isSubmenu) {
          parentPopup.submenuScope.requestOpen({
            id: contentId,
            viaKeyboard,
          })
          return
        }
        onToggleOpen?.(true)
      } else {
        onToggleClose?.()
        submenuScope.closeActiveBranch()
        parentPopup?.submenuScope.release(contentId)
      }
      setActiveInternal(isActive)
    },
    [contentId, isSubmenu, onToggleClose, onToggleOpen, parentPopup, submenuScope],
  )

  const closePopup = useCallback(
    ({ restoreFocus = true }: { restoreFocus?: boolean } = {}) => {
      const trigger = getTrigger()

      setActive(false)
      if (restoreFocus) {
        requestAnimationFrame(() => trigger?.focus())
      }
    },
    [getTrigger, setActive],
  )
  const close = useCallback(() => closePopup(), [closePopup])
  const closePopupChain = useCallback(
    (options: { restoreFocus?: boolean } = {}) => {
      if (parentPopup) {
        closePopup({ restoreFocus: false })
        parentPopup.closePopupChain(options)
        return
      }

      closePopup(options)
    },
    [closePopup, parentPopup],
  )

  const openFromParent = useCallback(
    (viaKeyboard: boolean) => setActive(true, viaKeyboard, false),
    [setActive],
  )

  const closeFromPointer = useCallback(() => {
    const hasFocus = popupRef.current?.matches(':focus-within')
    const trigger = triggerRef.current?.querySelector<HTMLElement>('[aria-haspopup="menu"]')

    closePopup({ restoreFocus: false })
    if (hasFocus) {
      trigger?.focus()
    }
  }, [closePopup])

  const pointerIntent = useSubmenuPointerIntent({
    active,
    contentRef: popupRef,
    enabled: isSubmenu && hoverSubmenu,
    onClose: closeFromPointer,
    onOpen: () =>
      parentPopup?.submenuScope.requestOpen({
        id: contentId,
        viaPointer: true,
      }),
    onSafeAreaExpire: ({ x, y }) => {
      const parentContent = parentPopup?.popupRef.current

      const root = parentContent?.getRootNode() as
        | ({ elementFromPoint?: Document['elementFromPoint'] } & Node)
        | undefined

      const target =
        typeof root?.elementFromPoint === 'function'
          ? root.elementFromPoint(x, y)
          : parentContent?.ownerDocument.elementFromPoint(x, y)

      if (parentContent && target?.closest(POPUP_CONTENT_SELECTOR) === parentContent) {
        const trigger = target
          .closest('.popup__submenu-hover-watch')
          ?.querySelector<HTMLElement>('[aria-haspopup="menu"][aria-controls]')
        const siblingId = trigger?.getAttribute('aria-controls')

        if (siblingId && trigger?.getAttribute('aria-disabled') !== 'true') {
          parentPopup?.submenuScope.requestOpen({ id: siblingId })
          return
        }
      }

      closeFromPointer()
    },
    triggerRef,
  })

  const submenuCallbacks = useRef({ closeFromPointer, openFromParent })
  const parentSubmenuScope = parentPopup?.submenuScope

  useEffect(() => {
    submenuCallbacks.current = { closeFromPointer, openFromParent }
  }, [closeFromPointer, openFromParent])

  useEffect(() => {
    if (!isSubmenu || !parentSubmenuScope) {
      return
    }

    return parentSubmenuScope.register({
      id: contentId,
      closeBranch: () => submenuCallbacks.current.closeFromPointer(),
      isPointerProtected: pointerIntent.isProtected,
      open: (viaKeyboard) => submenuCallbacks.current.openFromParent(viaKeyboard),
    })
  }, [contentId, isSubmenu, parentSubmenuScope, pointerIntent.isProtected])

  // /////////////////////////////////////
  // Position Calculation
  //
  // Calculates and applies popup position relative to trigger.
  // Always checks viewport bounds (for flipping), but only updates
  // styles if the calculated position differs from current position.
  // /////////////////////////////////////

  const growScrollArea = useCallback((amount: number): number => {
    const bounds = scrollBounds.current
    const growth = Math.min(amount, bounds.limit - bounds.available - bounds.growth)
    if (growth <= 0) {
      return 0
    }

    bounds.growth += growth
    popupRef.current?.style.setProperty(
      '--popup-available-height',
      `${bounds.available + bounds.growth}px`,
    )
    return growth
  }, [])

  const updatePosition = useEffectEvent(() => {
    const trigger = triggerRef.current
    const popup = popupRef.current
    if (!trigger || !popup) {
      return
    }

    const triggerRect = trigger.getBoundingClientRect()
    let popupRect = popup.getBoundingClientRect()

    // Gap between the popup and the trigger/viewport edges (in pixels)
    const offset = 8
    // Additional gap used in side mode so the child popup has breathing room from its parent
    const sideOffset = 4

    let top: number
    let left: number
    let caretLeft: number
    let fittedOnTop: boolean | undefined
    let growth = 0

    if (scrollArrows) {
      const scroll = popup.querySelector<HTMLElement>(
        `:scope > .${baseClass}__scroll-layout > .${baseClass}__overflow > .${baseClass}__scroll-container`,
      )
      if (scroll) {
        // Keep the menu against its trigger. If it cannot fit, give its scroll area the
        // space on the roomier side, with the header outside the scrolling region.
        const insets = popupRect.height - scroll.clientHeight
        const above = triggerRect.top - 2 * offset
        const below = window.innerHeight - triggerRect.bottom - 2 * offset
        const fullHeight = insets + scroll.scrollHeight
        fittedOnTop =
          verticalAlign === 'top'
            ? fullHeight <= above || above >= below
            : fullHeight > below && above > below
        const available = resolvedSide
          ? window.innerHeight - 2 * offset
          : fittedOnTop
            ? above
            : below
        const bounds = scrollBounds.current
        bounds.available = Math.max(0, available)
        bounds.limit = Math.max(
          bounds.available,
          Math.min(fullHeight, window.innerHeight - 2 * offset),
        )
        growth = Math.min(bounds.growth, bounds.limit - bounds.available)
        bounds.growth = growth
        const maxHeight = `${bounds.available + growth}px`
        if (popup.style.getPropertyValue('--popup-available-height') !== maxHeight) {
          popup.style.setProperty('--popup-available-height', maxHeight)
          popupRect = popup.getBoundingClientRect()
        }
      }
    }

    if (resolvedSide) {
      // /////////////////////////////////////
      // Side Positioning
      // Places the popup to the left or right of the parent popup (not just the trigger),
      // top-aligned with the trigger. Flips to the opposite side if there is not enough
      // viewport space.
      // /////////////////////////////////////

      const scrollContainer = popup.querySelector<HTMLElement>(
        `:scope > .${baseClass}__scroll-container`,
      )
      const popupPaddingTop = scrollContainer
        ? Number.parseFloat(window.getComputedStyle(scrollContainer).paddingTop) || 0
        : 0

      // Align the first menu item with the trigger by accounting for the popup's top padding.
      top = triggerRect.top - popupPaddingTop
      const maxTop = window.innerHeight - popupRect.height - offset
      top = Math.max(offset, Math.min(top, maxTop))

      // Use the parent popup's bounding rect as the reference for left/right positioning
      // so the child appears 4px from the parent popup edge, not just the trigger button.
      const anchorRect = parentPopup?.popupRef.current
        ? parentPopup.popupRef.current.getBoundingClientRect()
        : triggerRect

      if (resolvedSide === 'left') {
        left = anchorRect.left - popupRect.width - sideOffset
        if (left < offset) {
          // flip to right side
          left = anchorRect.right + sideOffset
        }
      } else {
        left = anchorRect.right + sideOffset
        if (left + popupRect.width + offset > window.innerWidth) {
          // flip to left side
          left = anchorRect.left - popupRect.width - sideOffset
        }
      }

      left = Math.max(
        offset,
        Math.min(left, Math.max(offset, window.innerWidth - popupRect.width - offset)),
      )

      // Caret not used in side mode; set a neutral value
      caretLeft = popupRect.width / 2

      setIsOnTop(false)
    } else {
      // /////////////////////////////////////
      // Vertical Positioning
      // Calculates the `top` position in absolute page coordinates.
      // Uses `verticalAlign` prop as the preferred direction, but flips
      // to the opposite side if there's not enough viewport space.
      // /////////////////////////////////////

      let onTop = verticalAlign === 'top'

      if (fittedOnTop !== undefined) {
        onTop = fittedOnTop
        top = onTop
          ? triggerRect.top - popupRect.height - offset + growth
          : triggerRect.bottom + offset - growth
      } else if (verticalAlign === 'bottom') {
        top = triggerRect.bottom + offset

        if (triggerRect.bottom + popupRect.height + offset > window.innerHeight) {
          // Try to flip above — only do so if there's actually enough room
          const topIfAbove = triggerRect.top - popupRect.height - offset
          if (topIfAbove >= 0) {
            top = topIfAbove
            onTop = true
          }
          // else: not enough room above either — keep below and let it overflow rather than going off-screen
        }
      } else {
        top = triggerRect.top - popupRect.height - offset

        if (triggerRect.top - popupRect.height - offset < 0) {
          top = triggerRect.bottom + offset
          onTop = false
        }
      }

      const maxTop = Math.max(offset, window.innerHeight - popupRect.height - offset)
      top = Math.max(offset, Math.min(top, maxTop))

      setIsOnTop(onTop)

      // /////////////////////////////////////
      // Horizontal Positioning
      // Calculates the `left` position based on `horizontalAlign` prop:
      // - 'left': aligns popup's left edge with trigger's left edge
      // - 'right': aligns popup's right edge with trigger's right edge
      // - 'center': centers popup horizontally relative to trigger
      // Then clamps to keep the popup within viewport bounds.
      // /////////////////////////////////////

      left =
        horizontalAlign === 'right'
          ? triggerRect.right - popupRect.width
          : horizontalAlign === 'center'
            ? triggerRect.left + triggerRect.width / 2 - popupRect.width / 2
            : triggerRect.left

      left = Math.max(offset, Math.min(left, window.innerWidth - popupRect.width - offset))

      // /////////////////////////////////////
      // Caret Positioning
      // Positions the caret arrow to point at the trigger's horizontal center.
      // Clamps between 12px from edges to prevent caret from overflowing the popup.
      // /////////////////////////////////////

      const triggerCenter = triggerRect.left + triggerRect.width / 2
      caretLeft = Math.max(12, Math.min(triggerCenter - left, popupRect.width - 12))
    }

    // /////////////////////////////////////
    // Apply Styles (only if changed)
    // Compares calculated position with current styles to avoid unnecessary
    // DOM updates during scroll. This prevents visual lag by relying on the absolute
    // positioning where possible (popup slightly lags behind when scrolling really fast),
    // while still allowing position changes when needed (e.g., sticky parent, viewport flip).
    // Values are rounded to match browser's CSS precision and avoid false updates.
    // /////////////////////////////////////

    const newTop = `${Math.round(top)}px`
    const newLeft = `${Math.round(left)}px`
    const newCaretLeft = `${Math.round(caretLeft)}px`
    const newPosition = 'fixed'

    if (popup.style.position !== newPosition) {
      popup.style.position = newPosition
    }
    if (popup.style.top !== newTop) {
      popup.style.top = newTop
    }
    if (popup.style.left !== newLeft) {
      popup.style.left = newLeft
    }
    if (popup.style.getPropertyValue('--caret-left') !== newCaretLeft) {
      popup.style.setProperty('--caret-left', newCaretLeft)
    }
    pointerIntent.updateSafeArea()
  })

  // /////////////////////////////////////
  // Click Outside Handler
  // Closes popup when clicking outside both the popup and trigger.
  // Distinguishes between parent and child popups:
  // - Click in child popup: parent stays open
  // - Click in parent popup: child closes
  // /////////////////////////////////////

  const handleClickOutside = useEffectEvent((e: MouseEvent) => {
    const path = e.composedPath()
    const isOutsidePopup = !path.some((target) => target === popupRef.current)
    const isOutsideTrigger = !path.some((target) => target === triggerRef.current)

    // Check if click is inside a popup portal
    const clickedPopupContent = path.find(
      (target): target is Element =>
        target instanceof Element && target.classList.contains('popup__content'),
    )

    // If the clicked popup contains this popup's trigger, it's a parent popup
    // and we should close. If it doesn't contain our trigger, it's a child popup
    // and we should stay open to avoid closing parent when interacting with child.
    const isInsideChildPopup =
      clickedPopupContent &&
      !isComposedDescendant({ ancestor: clickedPopupContent, element: triggerRef.current })

    if (isOutsidePopup && isOutsideTrigger && !isInsideChildPopup) {
      setActive(false)
    }
  })

  // /////////////////////////////////////
  // Keyboard Navigation
  // Handles keyboard interactions when popup is open:
  // - Escape: closes popup and returns focus to trigger
  // - Tab/Shift+Tab: closes menus; dialogs retain normal document tab order
  // - ArrowUp/ArrowDown: moves between menu items with wrapping
  // Focus is managed manually to support elements the browser might skip.
  // /////////////////////////////////////

  const handleKeyDown = useEffectEvent((e: KeyboardEvent) => {
    const popup = popupRef.current
    if (!popup || !active) {
      return
    }

    // Navigation candidates and their focused element must share a DOM root.
    const root = popup.getRootNode() as Document | ShadowRoot
    const activeElement = root.activeElement

    const activePopup = e
      .composedPath()
      .find(
        (target): target is Element =>
          target instanceof Element && target.classList.contains(`${baseClass}__content`),
      )

    if (activePopup && activePopup !== popup) {
      return
    }

    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      closePopup()
      return
    }

    if (e.key === 'ArrowRight' && popupRole === 'menu') {
      const trigger = activeElement?.closest<HTMLElement>(`.${baseClass}__trigger-wrap`)

      const nestedTrigger = trigger?.querySelector<HTMLElement>('button, [role="menuitem"]')

      if (nestedTrigger) {
        e.preventDefault()
        nestedTrigger.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Enter' }))
        return
      }
    }

    if (e.key === 'ArrowLeft' && parentPopup) {
      e.preventDefault()
      closePopup()
      return
    }

    if (e.key === 'Tab' && popupRole === 'menu') {
      if (e.shiftKey) {
        e.preventDefault()
        closePopupChain({ restoreFocus: true })
        return
      }

      setTimeout(closePopupChain)
      return
    }

    if (
      scrollHeader &&
      (e.key === 'Home' || e.key === 'End') &&
      activeElement?.matches('input, textarea, [contenteditable="true"]')
    ) {
      return
    }

    if (scrollHeader && e.key === ' ' && activeElement instanceof HTMLAnchorElement) {
      e.preventDefault()
      activeElement.click()
      return
    }

    if (['ArrowDown', 'ArrowUp', 'End', 'Home'].includes(e.key)) {
      const menuItems = getMenuItems(popup)
      if (menuItems.length > 0) {
        e.preventDefault()

        const currentIndex = menuItems.findIndex((item) => item === activeElement)

        const nextIndex =
          e.key === 'Home'
            ? 0
            : e.key === 'End'
              ? menuItems.length - 1
              : e.key === 'ArrowUp'
                ? currentIndex <= 0
                  ? menuItems.length - 1
                  : currentIndex - 1
                : currentIndex === -1 || currentIndex === menuItems.length - 1
                  ? 0
                  : currentIndex + 1

        menuItems.forEach((item, index) =>
          item.setAttribute('tabindex', index === nextIndex ? '0' : '-1'),
        )
        menuItems[nextIndex].focus()
        return
      }
    }

    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      const focusable = Array.from(popup.querySelectorAll<HTMLElement>(TABBABLE_SELECTOR))
      if (focusable.length === 0) {
        return
      }

      e.preventDefault()

      const currentIndex = focusable.findIndex((el) => el === activeElement)
      const goBackward = e.key === 'ArrowUp'

      let nextIndex: number
      if (currentIndex === -1) {
        nextIndex = goBackward ? focusable.length - 1 : 0
      } else if (goBackward) {
        nextIndex = currentIndex === 0 ? focusable.length - 1 : currentIndex - 1
      } else {
        nextIndex = currentIndex === focusable.length - 1 ? 0 : currentIndex + 1
      }

      focusable[nextIndex].focus()
    }
  })

  const handleSearchableFocusOut = useEffectEvent((event: FocusEvent) => {
    const next = event.relatedTarget
    const container = containerRef.current
    if (
      container &&
      next instanceof Element &&
      !isComposedDescendant({ ancestor: container, element: next })
    ) {
      closePopup({ restoreFocus: false })
    }
  })

  // /////////////////////////////////////
  // Click Handler for Actionable Elements
  // Closes popup when buttons/links inside are clicked (includes Enter/Space activation).
  // /////////////////////////////////////

  const handleActionableClick = useEffectEvent((event: MouseEvent) => {
    if (shouldCloseOnClick({ event, popup: popupRef.current })) {
      closePopup()
    }
  })

  // /////////////////////////////////////
  // Effect: Setup/Teardown position and focus management
  // /////////////////////////////////////

  useEffect(() => {
    if (!active) {
      const popup = popupRef.current
      if (popup) {
        // Clear inline position styles so the CSS `top: -9999px` rule on
        // `.popup__hidden-content` takes effect. Without this, the inline
        // styles set during positioning would win over the CSS rule, keeping
        // portaled children (e.g. a ReactSelect menu) visually on-screen.
        popup.style.position = ''
        popup.style.top = ''
        popup.style.left = ''
        popup.style.removeProperty('--popup-available-height')
        scrollBounds.current.growth = 0
      }
      return
    }

    const popup = popupRef.current
    if (!popup) {
      return
    }

    if (!popup.matches(':popover-open')) {
      popup.showPopover()
    }

    const menuItems = getMenuItems(popup)
    menuItems.forEach((item, index) => item.setAttribute('tabindex', index === 0 ? '0' : '-1'))

    // /////////////////////////////////////
    // Initial Position
    // Calculate and apply popup position.
    // getBoundingClientRect() forces synchronous layout.
    //
    // We call updatePosition() twice: once synchronously (so the popup
    // snaps to roughly the right place immediately rather than flashing
    // from -9999px) and once in a requestAnimationFrame, which fires
    // after the browser has finished laying out the newly-visible popup
    // content. The rAF call is the authoritative one — it catches cases
    // where the popup height wasn't stable yet during the first call
    // (e.g. ColumnSelection popup content rendering after hidden → visible
    // class switch), which was causing incorrect flip-to-top decisions.
    // /////////////////////////////////////

    updatePosition()
    const rafId = requestAnimationFrame(() => {
      updatePosition()
    })

    // /////////////////////////////////////
    // Focus Management
    // Searchable popups focus their input for both pointer and keyboard activation.
    // Other popups only move focus on keyboard activation.
    // /////////////////////////////////////

    const header = popup.querySelector(
      `:scope > .${baseClass}__scroll-layout > .${baseClass}__scroll-header`,
    )
    const focusFrame =
      header || openedViaKeyboardRef.current
        ? requestAnimationFrame(() => {
            const firstFocusable =
              header?.querySelector<HTMLElement>(TABBABLE_SELECTOR) ??
              getMenuItems(popup)[0] ??
              popup.querySelector<HTMLElement>(TABBABLE_SELECTOR)
            firstFocusable?.focus()
          })
        : undefined

    // Filtering can replace the first result after opening. Keep one result in the tab order.
    const menuObserver = header
      ? new MutationObserver(() => {
          const items = getMenuItems(popup)
          if (!items.some((item) => item.tabIndex === 0)) {
            items[0]?.setAttribute('tabindex', '0')
          }
        })
      : undefined
    menuObserver?.observe(popup, { childList: true, subtree: true })

    const resizeObserver = scrollArrows ? new ResizeObserver(() => updatePosition()) : undefined
    resizeObserver?.observe(popup)

    // /////////////////////////////////////
    // Event Listeners
    // - resize/scroll: recalculate position (only applies styles if changed)
    // - mousedown: detect clicks outside to close
    // - keydown: handle keyboard navigation
    // /////////////////////////////////////

    const ownerDocument = popup.ownerDocument
    const ownerWindow = ownerDocument.defaultView
    const scrollRoots: ShadowRoot[] = []
    let ancestor: Node | null = popup

    // Scroll events stay within their root, so every enclosing root needs a listener.
    while (ancestor) {
      if (ancestor.nodeType === Node.DOCUMENT_FRAGMENT_NODE && 'host' in ancestor) {
        const root = ancestor as ShadowRoot

        scrollRoots.push(root)
        ancestor = root.host
      } else {
        const slot =
          ancestor.nodeType === Node.ELEMENT_NODE ? (ancestor as Element).assignedSlot : null

        ancestor = slot ?? ancestor.parentNode
      }
    }

    ownerWindow?.addEventListener('resize', updatePosition)
    ownerWindow?.addEventListener('scroll', updatePosition, { capture: true, passive: true })

    for (const root of scrollRoots) {
      root.addEventListener('scroll', updatePosition, { capture: true, passive: true })
    }

    ownerDocument.addEventListener('mousedown', handleClickOutside)
    popup.addEventListener('keydown', handleKeyDown)
    if (!scrollArrows) {
      popup.addEventListener('click', handleActionableClick)
    }
    if (header) {
      popup.addEventListener('focusout', handleSearchableFocusOut)
    }

    return () => {
      cancelAnimationFrame(rafId)
      if (focusFrame !== undefined) {
        cancelAnimationFrame(focusFrame)
      }
      menuObserver?.disconnect()
      resizeObserver?.disconnect()
      ownerWindow?.removeEventListener('resize', updatePosition)
      ownerWindow?.removeEventListener('scroll', updatePosition, { capture: true })

      for (const root of scrollRoots) {
        root.removeEventListener('scroll', updatePosition, { capture: true })
      }

      ownerDocument.removeEventListener('mousedown', handleClickOutside)
      popup.removeEventListener('keydown', handleKeyDown)
      if (!scrollArrows) {
        popup.removeEventListener('click', handleActionableClick)
      }
      if (header) {
        popup.removeEventListener('focusout', handleSearchableFocusOut)
      }
      if (popup.matches(':popover-open')) {
        popup.hidePopover()
      }
    }
  }, [active, scrollArrows])

  useEffect(() => {
    if (forceOpen !== undefined) {
      setActive(forceOpen)
    }
  }, [forceOpen, setActive])

  const Trigger = (
    <PopupTrigger
      active={active}
      button={button}
      buttonAriaLabel={buttonAriaLabel}
      buttonType={buttonType}
      className={buttonClassName}
      contentId={contentId}
      disabled={disabled}
      isMenuItem={parentPopup?.popupRole === 'menu'}
      noBackground={noBackground}
      popupType={popupType}
      renderButton={renderButton}
      setActive={setActive}
      size={buttonSize}
    />
  )

  return (
    <div className={[baseClass, className].filter(Boolean).join(' ')} id={id} ref={containerRef}>
      <div className={`${baseClass}__trigger-wrap`} ref={triggerRef}>
        {showOnHover ? (
          <div
            className={`${baseClass}__on-hover-watch`}
            onMouseEnter={() => setActive(true)}
            onMouseLeave={() => setActive(false)}
            role="button"
            tabIndex={0}
          >
            {Trigger}
          </div>
        ) : hoverSubmenu && isSubmenu ? (
          <div {...pointerIntent.triggerProps} className={`${baseClass}__submenu-hover-watch`}>
            {Trigger}
          </div>
        ) : (
          Trigger
        )}
      </div>

      <PopupContext value={{ closePopupChain, popupRef, popupRole, submenuScope }}>
        <ThemeProvider targetRef={popupRef} theme={theme === 'auto' ? undefined : theme}>
          {/* eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions -- The container delegates dismissal to its interactive children's click and keyboard activation. */}
          <div
            {...pointerIntent.contentProps}
            aria-label={popupAriaLabel}
            className={
              active
                ? [
                    `${baseClass}__content`,
                    `${baseClass}--size-${size}`,
                    resolvedSide
                      ? `${baseClass}--side-${resolvedSide}`
                      : isOnTop
                        ? `${baseClass}--v-top`
                        : `${baseClass}--v-bottom`,
                    portalClassName,
                  ]
                    .filter(Boolean)
                    .join(' ')
                : // Do not share any class names between active and disabled popups, to make sure
                  // tests do not accidentally target inactive popups.
                  `${baseClass}__hidden-content`
            }
            data-popup-id={id || undefined}
            data-theme={theme === 'auto' ? undefined : theme}
            id={contentId}
            onClick={
              scrollArrows
                ? (event) => {
                    // The rows unmount on close. Let their React click handlers run first.
                    if (
                      shouldCloseOnClick({ event: event.nativeEvent, popup: event.currentTarget })
                    ) {
                      closePopup()
                    }
                  }
                : undefined
            }
            popover="manual"
            ref={popupRef}
            role={popupRole}
          >
            {scrollArrows && active && (
              <div className={`${baseClass}__scroll-layout`}>
                {scrollHeader && (
                  <div className={`${baseClass}__scroll-header`}>{scrollHeader}</div>
                )}
                <PopupScrollArea grow={growScrollArea} showScrollbar={showScrollbar}>
                  {render?.({ close })}
                  {children}
                </PopupScrollArea>
              </div>
            )}
            {!scrollArrows && (
              <div
                className={`${baseClass}__scroll-container${showScrollbar ? ` ${baseClass}__scroll-container--show-scrollbar` : ''}`}
              >
                {render?.({ close })}
                {children}
              </div>
            )}
            {caret && !resolvedSide && <div className={`${baseClass}__caret`} />}
          </div>
        </ThemeProvider>
      </PopupContext>
    </div>
  )
}
