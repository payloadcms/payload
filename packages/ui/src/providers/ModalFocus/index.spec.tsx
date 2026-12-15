import type { ReactNode } from 'react'

import { ModalContainer, ModalProvider, ModalToggler } from '@faceless-ui/modal'
import { describe, expect, test, vi } from 'vitest'
import { render } from 'vitest-browser-react'
import { userEvent } from 'vitest/browser'

import {
  expectFocus,
  PopupTestRoot,
} from '../../../../../test/__helpers/components/PopupTestRoot/index.js'
import { Modal } from '../../elements/Modal/index.js'
import { Popup, PopupList } from '../../elements/Popup/index.js'
import {
  getComposedParent,
  getRootNode,
  isComposedDescendant,
  isWithinInertTree,
} from '../../utilities/shadowDom.js'
import { ModalProvider as PayloadModalProvider } from '../Modal/index.js'
import { ModalFocusProvider, useModalFocus } from './index.js'

describe('document', () => runPopupFocusTests({ isShadowRoot: false }))
describe('shadow root', () => runPopupFocusTests({ isShadowRoot: true }))

test('should traverse shadow roots from another document', async () => {
  const frame = document.createElement('iframe')

  document.body.append(frame)

  try {
    const frameDocument = frame.contentDocument!
    const host = frameDocument.createElement('div')
    const shadow = host.attachShadow({ mode: 'open' })
    const button = frameDocument.createElement('button')

    frameDocument.body.append(host)
    shadow.append(button)
    host.inert = true

    expect(getRootNode({ element: button })).toBe(shadow)
    expect(getRootNode({ element: host })).toBe(frameDocument)
    expect(getComposedParent({ element: button })).toBe(host)
    expect(isComposedDescendant({ ancestor: host, element: button })).toBe(true)
    expect(isWithinInertTree({ element: button })).toBe(true)
  } finally {
    frame.remove()
  }
})

test('should restore shadow background attributes when the modal provider unmounts', async () => {
  const host = document.createElement('div')
  const shadow = host.attachShadow({ mode: 'open' })
  const mount = document.createElement('div')
  const background = document.createElement('button')

  background.setAttribute('aria-hidden', 'false')
  shadow.append(mount, background)
  document.body.append(host)

  const screen = await render(
    <PayloadModalProvider>
      <Modal openOnInit slug="unmount-shadow-modal">
        <h2>Unmount shadow modal</h2>
        <button type="button">Modal action</button>
      </Modal>
      <ModalContainer />
    </PayloadModalProvider>,
    { container: mount },
  )
  let hasUnmounted = false

  try {
    await expect.poll(() => background.inert).toBe(true)
    await expect.poll(() => background.getAttribute('aria-hidden')).toBe('false')
    await screen.unmount()
    hasUnmounted = true
    expect(background.hasAttribute('inert')).toBe(false)
    expect(background.getAttribute('aria-hidden')).toBe('false')
  } finally {
    if (!hasUnmounted) {
      await screen.unmount()
    }
    host.remove()
  }
})

test('should release shadow focus listeners when focus leaves their tree', async () => {
  const host = document.createElement('div')
  const shadow = host.attachShadow({ mode: 'open' })
  const button = document.createElement('button')

  button.textContent = 'Shadow opener'
  shadow.append(button)
  document.body.append(host)

  const removeListener = vi.spyOn(shadow, 'removeEventListener')
  const screen = await render(
    <ModalFocusProvider>
      <button type="button">Outside shadow</button>
    </ModalFocusProvider>,
  )

  try {
    button.focus()
    await screen.getByRole('button', { name: 'Outside shadow' }).click()
    expect(removeListener.mock.calls.some(([type]) => type === 'focusin')).toBe(true)
  } finally {
    await screen.unmount()
    host.remove()
    vi.restoreAllMocks()
  }
})

function runPopupFocusTests({ isShadowRoot }: { isShadowRoot: boolean }) {
  function Root({ children }: { children: ReactNode }) {
    return <PopupTestRoot isShadowRoot={isShadowRoot}>{children}</PopupTestRoot>
  }

  test.each([
    { name: 'omitted', focusTrapOptions: undefined },
    { name: 'undefined', focusTrapOptions: { isolateSubtrees: undefined } },
  ])(
    'should default to isolation when isolateSubtrees is $name and restore focus on closing',
    async ({ focusTrapOptions }) => {
      const screen = await render(
        <PayloadModalProvider generateCSS={false}>
          <main data-testid="background">
            <ModalToggler slug="isolated-dialog">Open dialog</ModalToggler>
          </main>
          <Modal focusTrapOptions={focusTrapOptions} lockBodyScroll={false} slug="isolated-dialog">
            <h2>Isolated dialog</h2>
            <input aria-label="Dialog value" />
            <ModalToggler slug="isolated-dialog">Close dialog</ModalToggler>
          </Modal>
          <ModalContainer />
        </PayloadModalProvider>,
        { wrapper: Root },
      )

      try {
        const opener = screen.getByRole('button', {
          name: 'Open modal isolated-dialog',
          exact: true,
        })

        await opener.click()
        await expect.element(screen.getByTestId('background')).toHaveAttribute('inert')
        await expectFocus({ locator: screen.getByRole('heading', { name: 'Isolated dialog' }) })
        await userEvent.keyboard('{Tab}')
        await expectFocus({ locator: screen.getByRole('textbox', { name: 'Dialog value' }) })
        await screen
          .getByRole('dialog', { name: 'Isolated dialog' })
          .getByRole('button', { name: 'Close modal isolated-dialog', exact: true })
          .click()
        await expect.element(screen.getByTestId('background')).not.toHaveAttribute('inert')
        await expectFocus({ locator: opener })
      } finally {
        await screen.unmount()
      }
    },
  )

  test.each([
    { name: 'without trapping', trapFocus: false, isolateSubtrees: true },
    { name: 'with isolation disabled', trapFocus: true, isolateSubtrees: false },
  ])('should allow background interaction $name', async ({ trapFocus, isolateSubtrees }) => {
    let backgroundClicks = 0
    const screen = await render(
      <PayloadModalProvider generateCSS={false}>
        <main data-testid="background">
          <button
            onClick={() => {
              backgroundClicks += 1
            }}
            type="button"
          >
            Background action
          </button>
        </main>
        <Modal
          closeOnBlur={false}
          focusTrapOptions={{ isolateSubtrees }}
          lockBodyScroll={false}
          openOnInit
          slug="interactive-dialog"
          trapFocus={trapFocus}
        >
          <h2>Interactive dialog</h2>
          <button type="button">Dialog action</button>
        </Modal>
        <ModalContainer />
      </PayloadModalProvider>,
      { wrapper: Root },
    )

    try {
      await expect.element(screen.getByRole('dialog')).toBeVisible()
      await expect.element(screen.getByTestId('background')).not.toHaveAttribute('inert')

      const action = screen.getByRole('button', { name: 'Background action', exact: true })

      await action.click()
      expect(backgroundClicks).toBe(1)

      if (!trapFocus) {
        await expectFocus({ locator: action })
        await expect.element(screen.getByRole('dialog')).toHaveAttribute('aria-modal', 'false')
      }
    } finally {
      await screen.unmount()
    }
  })

  test('should pass native inert through to an untrapped dialog', async () => {
    const screen = await render(
      <PayloadModalProvider generateCSS={false}>
        <button data-testid="background" type="button">
          Background action
        </button>
        <Modal
          data-testid="native-inert"
          inert
          lockBodyScroll={false}
          openOnInit
          slug="native-inert"
          trapFocus={false}
        >
          <input aria-label="Inert dialog value" />
        </Modal>
        <ModalContainer />
      </PayloadModalProvider>,
      { wrapper: Root },
    )

    try {
      await expect.element(screen.getByTestId('native-inert')).toHaveAttribute('inert')
      await expect.element(screen.getByTestId('background')).not.toHaveAttribute('inert')
      await screen.getByTestId('background').click()
      await expectFocus({ locator: screen.getByTestId('background') })
    } finally {
      await screen.unmount()
    }
  })

  test('should transfer isolation to a nested dialog and restore its parent', async () => {
    const screen = await render(
      <PayloadModalProvider generateCSS={false}>
        <main data-testid="background">
          <ModalToggler slug="parent-dialog">Open parent</ModalToggler>
        </main>
        <Modal data-testid="parent-dialog" lockBodyScroll={false} slug="parent-dialog">
          <h2>Parent dialog</h2>
          <ModalToggler slug="child-dialog">Open child</ModalToggler>
          <ModalToggler slug="parent-dialog">Close parent</ModalToggler>
        </Modal>
        <Modal data-testid="child-dialog" lockBodyScroll={false} slug="child-dialog">
          <h2>Child dialog</h2>
          <ModalToggler slug="child-dialog">Close child</ModalToggler>
        </Modal>
        <ModalContainer />
      </PayloadModalProvider>,
      { wrapper: Root },
    )

    try {
      await screen.getByRole('button', { name: 'Open modal parent-dialog', exact: true }).click()
      const opener = screen.getByRole('button', { name: 'Open modal child-dialog', exact: true })

      await opener.click()
      await expect.element(screen.getByTestId('parent-dialog')).toHaveAttribute('inert')
      await expect.element(screen.getByTestId('child-dialog')).not.toHaveAttribute('inert')
      await expectFocus({ locator: screen.getByRole('heading', { name: 'Child dialog' }) })
      await screen
        .getByTestId('child-dialog')
        .getByRole('button', { name: 'Close modal child-dialog', exact: true })
        .click()
      await expect.element(screen.getByTestId('parent-dialog')).not.toHaveAttribute('inert')
      await expect.element(screen.getByTestId('background')).toHaveAttribute('inert')
      await expectFocus({ locator: opener })
      await screen
        .getByTestId('parent-dialog')
        .getByRole('button', { name: 'Close modal parent-dialog', exact: true })
        .click()
      await expect.element(screen.getByTestId('background')).not.toHaveAttribute('inert')
    } finally {
      await screen.unmount()
    }
  })

  test('should remember the action and parent menu triggers for focus restoration', async () => {
    let targets: readonly HTMLElement[] = []
    const screen = await render(
      <ModalFocusProvider>
        <PopupFixture
          onCapture={({ captured }) => {
            targets = captured
          }}
        />
      </ModalFocusProvider>,
      { wrapper: Root },
    )
    const trigger = screen.getByRole('button', { name: 'Actions', exact: true })

    trigger.element().focus()
    await userEvent.keyboard('{Enter}')
    const nested = screen.getByRole('menuitem', { name: 'More actions', exact: true })

    await expectFocus({ locator: nested })
    await userEvent.keyboard('{Enter}')
    const opener = screen.getByRole('menuitem', { name: 'Open modal', exact: true })

    await expectFocus({ locator: opener })
    const expectedTargets = [opener.element(), nested.element(), trigger.element()]

    await userEvent.keyboard('{Enter}')
    expect(targets).toEqual(expectedTargets)
  })

  test('should remember the control activated with the keyboard', async () => {
    let targets: readonly HTMLElement[] = []

    function Controls() {
      const { getReturnFocusTargets } = useModalFocus()
      const capture = () => {
        targets = getReturnFocusTargets()
      }

      return (
        <Popup button="Actions" popupType="dialog">
          <div data-popup-prevent-close>
            <PopupTestRoot isShadowRoot>
              <button onClick={capture} type="button">
                First action
              </button>
              <button onClick={capture} type="button">
                Second action
              </button>
            </PopupTestRoot>
          </div>
        </Popup>
      )
    }

    const screen = await render(
      <ModalFocusProvider>
        <Controls />
      </ModalFocusProvider>,
      { wrapper: Root },
    )
    const trigger = screen.getByRole('button', { name: 'Actions', exact: true })

    await trigger.click()
    const first = screen.getByRole('button', { name: 'First action' })
    const second = screen.getByRole('button', { name: 'Second action' })
    const expectedTargets = [second.element(), trigger.element()]

    for (const key of ['{Enter}', ' ']) {
      targets = []
      first.element().focus()
      await userEvent.keyboard('{Tab}')
      await expectFocus({ locator: second })
      await userEvent.keyboard(key)
      expect(targets).toEqual(expectedTargets)
    }
  })

  test('should remember a focusable host when clicking its content', async () => {
    let getTargets: () => readonly HTMLElement[] = () => []

    function Controls() {
      getTargets = useModalFocus().getReturnFocusTargets

      return (
        <Popup button="Actions" popupType="dialog">
          <div data-popup-prevent-close>
            <PopupTestRoot isShadowRoot tabIndex={0}>
              <span>Embedded action</span>
            </PopupTestRoot>
          </div>
        </Popup>
      )
    }

    const screen = await render(
      <ModalFocusProvider>
        <Controls />
      </ModalFocusProvider>,
      { wrapper: Root },
    )
    const trigger = screen.getByRole('button', { name: 'Actions', exact: true })

    await trigger.click()
    const content = screen.getByText('Embedded action', { exact: true })
    const host = (content.element().getRootNode() as ShadowRoot).host

    await content.click()
    expect(getTargets()).toEqual([host, trigger.element()])
  })

  describe.each([
    { context: 'with styling classes', shouldRemoveClasses: false },
    { context: 'without styling classes', shouldRemoveClasses: true },
  ])('$context', ({ shouldRemoveClasses }) => {
    test('should remember parent menu triggers for focus restoration', async () => {
      let targets: readonly HTMLElement[] = []
      const screen = await render(
        <ModalFocusProvider>
          <PopupFixture
            onCapture={({ captured }) => {
              targets = captured
            }}
          />
        </ModalFocusProvider>,
        { wrapper: Root },
      )
      const root = screen.getByRole('button', { name: 'Actions', exact: true })

      await root.click()
      const nested = screen.getByRole('menuitem', { name: 'More actions', exact: true })

      await nested.click()
      const opener = screen.getByRole('menuitem', { name: 'Open modal', exact: true })
      const expectedTargets = [opener.element(), nested.element(), root.element()]

      if (shouldRemoveClasses) {
        const domRoot = root.element().getRootNode() as Document | ShadowRoot

        for (const element of domRoot.querySelectorAll('.popup, .popup__trigger-wrap')) {
          element.classList.remove('popup', 'popup__trigger-wrap')
        }
      }

      await opener.click()

      expect(targets).toEqual(expectedTargets)
    })
  })

  test('should share opener listeners as closed modals mount and remove them on unmount', async () => {
    const addListener = vi.spyOn(document, 'addEventListener')
    const removeListener = vi.spyOn(document, 'removeEventListener')

    try {
      const screen = await render(<Fixture count={1} />, { wrapper: Root })

      for (const event of ['click', 'focusin', 'pointerdown']) {
        expect(addListener.mock.calls.filter(([type]) => type === event)).toHaveLength(1)
      }

      await screen.rerender(<Fixture count={12} />)

      for (const event of ['click', 'focusin', 'pointerdown']) {
        const registrations = addListener.mock.calls.filter(([type]) => type === event)

        expect(registrations).toHaveLength(1)
      }

      await screen.unmount()

      for (const event of ['click', 'focusin', 'pointerdown']) {
        const registration = addListener.mock.calls.find(([type]) => type === event)!

        expect(removeListener.mock.calls).toContainEqual(registration)
      }
    } finally {
      vi.restoreAllMocks()
    }
  })
}

function Fixture({ count }: { count: number }) {
  return (
    <ModalProvider transTime={0}>
      <ModalFocusProvider>
        {Array.from({ length: count }, (_, index) => (
          <Modal key={index} slug={`closed-modal-${index}`}>
            <h2>Closed modal {index}</h2>
          </Modal>
        ))}
        <ModalContainer />
      </ModalFocusProvider>
    </ModalProvider>
  )
}

function PopupFixture({
  onCapture,
}: {
  onCapture: ({ captured }: { captured: readonly HTMLElement[] }) => void
}) {
  const { getReturnFocusTargets } = useModalFocus()

  return (
    <Popup button="Actions" popupType="menu" theme="auto">
      <Popup button="More actions" popupType="menu" theme="auto">
        <PopupList.Button onClick={() => onCapture({ captured: getReturnFocusTargets() })}>
          Open modal
        </PopupList.Button>
      </Popup>
    </Popup>
  )
}
