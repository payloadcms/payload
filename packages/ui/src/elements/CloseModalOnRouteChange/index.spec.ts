// @vitest-environment jsdom
import React, { act, StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { CloseModalOnRouteChange } from './index.js'

const { closeAllModalsMock, mockState } = vi.hoisted(() => ({
  closeAllModalsMock: vi.fn(),
  mockState: {
    modalState: {} as Record<string, { isOpen?: boolean }>,
    pathname: '/admin/collections/posts',
  },
}))

vi.mock('@faceless-ui/modal', () => ({
  useModal: () => ({
    closeAllModals: closeAllModalsMock,
    modalState: mockState.modalState,
  }),
}))

vi.mock('next/navigation.js', () => ({
  usePathname: () => mockState.pathname,
}))

const cleanups: Array<() => void> = []
let previousActEnv: unknown

function renderCloseModal({ strictMode = false }: { strictMode?: boolean } = {}) {
  const container = document.createElement('div')
  const root = createRoot(container)

  const renderElement = () => {
    const element = React.createElement(CloseModalOnRouteChange)
    return strictMode ? React.createElement(StrictMode, null, element) : element
  }

  act(() => {
    root.render(renderElement())
  })

  cleanups.push(() => {
    act(() => {
      root.unmount()
    })
  })

  return {
    rerender: () => {
      act(() => {
        root.render(renderElement())
      })
    },
  }
}

beforeEach(() => {
  previousActEnv = (globalThis as { IS_REACT_ACT_ENVIRONMENT?: unknown }).IS_REACT_ACT_ENVIRONMENT
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  closeAllModalsMock.mockReset()
  mockState.modalState = {}
  mockState.pathname = '/admin/collections/posts'
})

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) {
    cleanup()
  }
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: unknown }).IS_REACT_ACT_ENVIRONMENT = previousActEnv
})

describe('CloseModalOnRouteChange', () => {
  it('should not close modals on initial render', () => {
    mockState.modalState = { 'confirm-modal': { isOpen: true } }

    renderCloseModal()

    expect(closeAllModalsMock).not.toHaveBeenCalled()
  })

  it('should not close modals when effects reconnect without a pathname change', () => {
    mockState.modalState = { 'confirm-modal': { isOpen: true } }

    renderCloseModal({ strictMode: true })

    expect(closeAllModalsMock).not.toHaveBeenCalled()
  })

  it('should not dispatch closeAllModals on route change when no modal is open', () => {
    mockState.modalState = {}

    const { rerender } = renderCloseModal()

    mockState.pathname = '/admin/collections/posts/1'
    rerender()

    expect(closeAllModalsMock).not.toHaveBeenCalled()
  })

  it('should call closeAllModals on route change when a modal is open', () => {
    mockState.modalState = { 'confirm-modal': { isOpen: true } }

    const { rerender } = renderCloseModal()

    mockState.pathname = '/admin/collections/posts/1'
    rerender()

    expect(closeAllModalsMock).toHaveBeenCalledTimes(1)
  })
})
