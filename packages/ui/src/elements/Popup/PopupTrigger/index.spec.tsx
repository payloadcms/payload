import type { ButtonHTMLAttributes, ReactNode } from 'react'

import { describe, expect, test, vi } from 'vitest'
import { render } from 'vitest-browser-react'

import { PopupTestRoot } from '../../../../../../test/__helpers/components/PopupTestRoot/index.js'

import { PopupTrigger } from './index.js'

describe('document', () => runPopupTriggerTests({ isShadowRoot: false }))
describe('shadow root', () => runPopupTriggerTests({ isShadowRoot: true }))

function runPopupTriggerTests({ isShadowRoot }: { isShadowRoot: boolean }) {
  function Root({ children }: { children: ReactNode }) {
    return <PopupTestRoot isShadowRoot={isShadowRoot}>{children}</PopupTestRoot>
  }

  test('should use a custom button as the only interactive popup trigger', async () => {
    // Additional coverage for PYLD-3645 and PYLD-3697.
    const setActive = vi.fn()
    const screen = await render(
      <PopupTrigger
        active={false}
        button={<button type="button">Open options</button>}
        buttonType="custom"
        contentId="popup-content"
        popupType="menu"
        setActive={setActive}
      />,
      { wrapper: Root },
    )

    const trigger = screen.getByRole('button', { name: 'Open options' })

    expect(screen.getByRole('button').all()).toHaveLength(1)
    await expect.element(trigger).toHaveAttribute('aria-controls', 'popup-content')
    await expect.element(trigger).toHaveAttribute('aria-expanded', 'false')
    await trigger.click()
    expect(setActive).toHaveBeenCalledWith(true, false)
  })

  test('should activate when a custom button prevents its click default', async () => {
    // Additional coverage for PYLD-3645 and PYLD-3697.
    const setActive = vi.fn()
    const screen = await render(
      <PopupTrigger
        active={false}
        button={<PreventingButton>Open options</PreventingButton>}
        buttonType="custom"
        contentId="popup-content"
        popupType="menu"
        setActive={setActive}
      />,
      { wrapper: Root },
    )

    await screen.getByRole('button', { name: 'Open options' }).click()
    expect(setActive).toHaveBeenCalledWith(true, false)
  })

  test.each([
    { buttonDisabled: false, disabled: true },
    { buttonDisabled: true, disabled: false },
  ])(
    'should disable a custom native trigger with Popup disabled=$disabled and button disabled=$buttonDisabled',
    async ({ buttonDisabled, disabled }) => {
      const screen = await render(
        <PopupTrigger
          active={false}
          button={
            <button disabled={buttonDisabled} type="button">
              Open options
            </button>
          }
          buttonType="custom"
          contentId="popup-content"
          disabled={disabled}
          popupType="menu"
          setActive={() => {}}
        />,
        { wrapper: Root },
      )

      expect(screen.getByRole('button', { name: 'Open options' }).element()).toHaveProperty(
        'disabled',
        true,
      )
    },
  )
}

function PreventingButton(props: ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      {...props}
      onClick={(event) => {
        event.preventDefault()
        props.onClick?.(event)
      }}
      type="button"
    />
  )
}
