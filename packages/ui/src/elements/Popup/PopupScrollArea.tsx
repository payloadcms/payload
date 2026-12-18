'use client'

import type { FocusEvent, ReactNode } from 'react'

import { useEffect, useRef, useState } from 'react'

import { ChevronIcon } from '../../icons/Chevron/index.js'

const rowsPerSecond = 15

type ScrollDirection = 'down' | 'up'

export function PopupScrollArea({
  children,
  grow,
  showScrollbar,
}: {
  children: ReactNode
  grow: (amount: number) => number
  showScrollbar: boolean
}) {
  const scrollRef = useRef<HTMLDivElement>(null)
  const contentRef = useRef<HTMLDivElement>(null)
  const lastScrollTop = useRef(0)
  const lastScrollEnd = useRef(0)
  const [canScrollUp, setCanScrollUp] = useState(false)
  const [canScrollDown, setCanScrollDown] = useState(false)
  const [hoveredDirection, setHoveredDirection] = useState<null | ScrollDirection>(null)

  const updateEdges = () => {
    const scroll = scrollRef.current
    if (scroll) {
      lastScrollTop.current = scroll.scrollTop
      lastScrollEnd.current = scroll.scrollHeight - scroll.clientHeight
      const up = scroll.scrollTop > 1
      const down = lastScrollEnd.current - scroll.scrollTop > 1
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

  const handleScroll = () => {
    const scroll = scrollRef.current
    if (scroll) {
      const previous = lastScrollTop.current
      const delta = scroll.scrollTop - previous
      // First reveal more rows by growing toward the opposite viewport edge.
      // Once the panel reaches that edge, the same input scrolls the rows.
      if (delta > 0 && previous <= 1) {
        scroll.scrollTop = Math.max(0, delta - grow(delta))
      } else if (delta < 0 && lastScrollEnd.current - previous <= 1) {
        const grown = grow(-delta)
        scroll.scrollTop = scroll.scrollHeight - scroll.clientHeight - Math.max(0, -delta - grown)
      }
    }
    updateEdges()
  }

  const revealFocus = (event: FocusEvent<HTMLDivElement>) => {
    const scroll = event.currentTarget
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
        onScroll={handleScroll}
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
