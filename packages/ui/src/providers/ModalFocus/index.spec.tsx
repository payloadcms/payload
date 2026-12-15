import type { ReactNode } from 'react'

import { ModalContainer } from '@faceless-ui/modal'
import { describe, expect, test } from 'vitest'
import { render } from 'vitest-browser-react'
import { userEvent } from 'vitest/browser'

import {
  expectFocus,
  PopupTestRoot,
} from '../../../../../test/__helpers/components/PopupTestRoot/index.js'
import { Modal } from '../../elements/Modal/index.js'
import { Popup, PopupList } from '../../elements/Popup/index.js'
import { ModalProvider as PayloadModalProvider } from '../Modal/index.js'
import { ModalFocusProvider, useModalFocus } from './index.js'

describe('document', () => runPopupFocusTests({ isShadowRoot: false }))
describe('shadow root', () => runPopupFocusTests({ isShadowRoot: true }))

function runPopupFocusTests({ isShadowRoot }: { isShadowRoot: boolean }) {
  function Root({ children }: { children: ReactNode }) {
    return <PopupTestRoot isShadowRoot={isShadowRoot}>{children}</PopupTestRoot>
  }

  describe('Modal wrapper', () => {
    test.each([
      { name: 'focusTrapOptions is omitted', focusTrapOptions: undefined, isolated: true },
      {
        name: 'focusTrapOptions.isolateSubtrees is undefined',
        focusTrapOptions: { isolateSubtrees: undefined },
        isolated: true,
      },
      {
        name: 'focusTrapOptions.isolateSubtrees is false',
        focusTrapOptions: { isolateSubtrees: false },
        isolated: false,
      },
    ])('uses isolateSubtrees=$isolated when $name', async ({ focusTrapOptions, isolated }) => {
      const screen = await render(
        <PayloadModalProvider generateCSS={false}>
          <button data-testid="background" type="button">
            Background action
          </button>
          <Modal
            focusTrapOptions={focusTrapOptions}
            lockBodyScroll={false}
            openOnInit
            slug="wrapper-dialog"
          >
            <h2>Wrapper dialog</h2>
            <button type="button">Dialog action</button>
          </Modal>
          <ModalContainer />
        </PayloadModalProvider>,
        { wrapper: Root },
      )

      try {
        await expect.element(screen.getByRole('dialog')).toBeVisible()

        if (isolated) {
          await expect.element(screen.getByTestId('background')).toHaveAttribute('inert')
        } else {
          await expect.element(screen.getByTestId('background')).not.toHaveAttribute('inert')
        }
      } finally {
        await screen.unmount()
      }
    })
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

  test('should remember parent menu triggers after pointer activation', async () => {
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

    await trigger.click()
    const nested = screen.getByRole('menuitem', { name: 'More actions', exact: true })

    await nested.click()
    const opener = screen.getByRole('menuitem', { name: 'Open modal', exact: true })
    const expectedTargets = [opener.element(), nested.element(), trigger.element()]

    await opener.click()

    expect(targets).toEqual(expectedTargets)
  })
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
