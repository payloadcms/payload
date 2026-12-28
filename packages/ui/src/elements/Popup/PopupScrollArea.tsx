'use client'

import type { FocusEvent, ReactNode } from 'react'

import { useEffect, useRef, useState } from 'react'

import { ChevronIcon } from '../../icons/Chevron/index.js'

const rowsPerSecond = 15

type ScrollDirection = 'down' | 'up'

export function PopupScrollArea({
  children,
  showScrollbar,
}: {
  children: ReactNode
  showScrollbar: boolean
}) {
  const scrollRef = useRef<HTMLDivElement>(null)
  const contentRef = useRef<HTMLDivElement>(null)
  const [canScrollUp, setCanScrollUp] = useState(false)
  const [canScrollDown, setCanScrollDown] = useState(false)
  const [hoveredDirection, setHoveredDirection] = useState<null | ScrollDirection>(null)

  const updateEdges = () => {
    const scroll = scrollRef.current
    if (scroll) {
      const up = scroll.scrollTop > 1
      const down = scroll.scrollHeight - scroll.clientHeight - scroll.scrollTop > 1
      setCanScrollUp(up)
      setCanScrollDown(down)
      setHoveredDirection((direction) =>
        (direction === 'down' && down) || (direction === 'up' && up) ? direction : null,
      )
    }
  }

  useEffect(() => {
    const scroll = scrollRef.current
    const content = contentRef.current
    if (!scroll || !content) {
      return
    }

    const observer = new ResizeObserver(updateEdges)
    observer.observe(scroll)
    observer.observe(content)
    return () => observer.disconnect()
  }, [])

  const canScrollInHoveredDirection = hoveredDirection === 'up' ? canScrollUp : canScrollDown

  useEffect(() => {
    const scroll = scrollRef.current
    const ownerWindow = scroll?.ownerDocument.defaultView
    if (!hoveredDirection || !canScrollInHoveredDirection || !scroll || !ownerWindow) {
      return
    }

    const scrollRow = () => {
      const arrow = scroll.parentElement?.querySelector<HTMLElement>(
        `[data-scroll-arrow="${hoveredDirection}"]`,
      )
      const step = arrow?.offsetHeight ?? 0
      scroll.scrollTop += hoveredDirection === 'up' ? -step : step
    }
    const stop = () => setHoveredDirection(null)

    scrollRow()
    const timer = ownerWindow.setInterval(scrollRow, 1000 / rowsPerSecond)
    ownerWindow.addEventListener('blur', stop)
    return () => {
      ownerWindow.clearInterval(timer)
      ownerWindow.removeEventListener('blur', stop)
    }
  }, [canScrollInHoveredDirection, hoveredDirection])

  const revealFocus = (event: FocusEvent<HTMLDivElement>) => {
    const scroll = event.currentTarget
    // Focus events from nested popovers also bubble to the parent scroll area.
    if (event.target.closest('.popup__content') !== scroll.closest('.popup__content')) {
      return
    }

    const row = event.target.getBoundingClientRect()
    const viewport = scroll.getBoundingClientRect()
    const up = scroll.parentElement?.querySelector<HTMLElement>('[data-scroll-arrow="up"]')
    const down = scroll.parentElement?.querySelector<HTMLElement>('[data-scroll-arrow="down"]')
    const hiddenAbove = viewport.top + (up?.offsetHeight ?? 0) - row.top
    const hiddenBelow = row.bottom - (viewport.bottom - (down?.offsetHeight ?? 0))

    if (hiddenAbove > 0) {
      scroll.scrollTop -= hiddenAbove
    } else if (hiddenBelow > 0) {
      scroll.scrollTop += hiddenBelow
    }
  }

  const renderArrow = (direction: ScrollDirection) => (
    <div
      aria-hidden="true"
      className="popup__scroll-arrow"
      data-scroll-arrow={direction}
      onPointerEnter={(event) => {
        if (event.pointerType === 'mouse') {
          setHoveredDirection(direction)
        }
      }}
      onPointerLeave={() => setHoveredDirection(null)}
    >
      <ChevronIcon direction={direction} />
    </div>
  )

  return (
    <div className="popup__overflow">
      <div
        className={`popup__scroll-container${showScrollbar ? ' popup__scroll-container--show-scrollbar' : ''}`}
        onFocus={revealFocus}
        onScroll={updateEdges}
        ref={scrollRef}
        role="presentation"
      >
        <div ref={contentRef}>{children}</div>
      </div>
      {canScrollUp && renderArrow('up')}
      {canScrollDown && renderArrow('down')}
    </div>
  )
}
