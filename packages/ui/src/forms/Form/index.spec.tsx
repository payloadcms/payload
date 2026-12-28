import React, { Activity, StrictMode, useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { render } from 'vitest-browser-react'

import { useFormFields } from './context.js'
import { Form } from './index.js'

vi.mock('../../providers/DocumentInfo/index.js', () => ({
  useDocumentInfo: () => ({ id: 'doc-1', collectionSlug: 'posts', docConfig: null }),
}))

vi.mock('../../providers/Locale/index.js', () => ({
  useLocale: () => ({ code: 'en' }),
}))

vi.mock('../../providers/Auth/index.js', () => ({
  useAuth: () => ({ refreshCookie: vi.fn(), user: null }),
}))

vi.mock('../../providers/UploadHandlers/index.js', () => ({
  useUploadHandlers: () => ({ getUploadHandler: vi.fn() }),
}))

vi.mock('../../providers/Config/index.js', () => ({
  useConfig: () => ({ config: { admin: {}, routes: { api: '/api' } } }),
}))

vi.mock('../../providers/Operation/index.js', () => ({
  useOperation: () => 'update',
}))

vi.mock('../../providers/ServerFunctions/index.js', () => ({
  useServerFunctions: () => ({ getFormState: vi.fn() }),
}))

vi.mock('../../providers/Translation/index.js', () => ({
  useTranslation: () => ({ i18n: {}, t: (k: string) => k }),
}))

vi.mock('../../providers/RouteTransition/index.js', () => ({
  useRouteTransition: () => ({ startRouteTransition: vi.fn() }),
}))

vi.mock('../../providers/RouterAdapter/index.js', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
}))

const makeState = (value: string) => ({
  title: { initialValue: value, valid: true, value },
})

const FieldConsumer = () => {
  const [titleField, dispatch] = useFormFields(([fields, dispatchFields]) => [
    fields?.title,
    dispatchFields,
  ])

  return (
    <div>
      <span data-testid="title-value">{String(titleField?.value ?? '')}</span>
      <button
        data-testid="edit-btn"
        onClick={() =>
          dispatch({
            type: 'UPDATE',
            path: 'title',
            value: 'edited-value',
          })
        }
        type="button"
      >
        Edit
      </button>
    </div>
  )
}

describe('Form initialState effect under StrictMode and Activity', () => {
  it('preserves user edits across Activity hide/show when initialState reference is unchanged', async () => {
    const initialA = makeState('initial-a')

    const Harness = () => {
      const [hidden, setHidden] = useState(false)
      return (
        <StrictMode>
          <button
            data-testid="toggle-activity-btn"
            onClick={() => setHidden((h) => !h)}
            type="button"
          >
            Toggle
          </button>
          <Activity mode={hidden ? 'hidden' : 'visible'}>
            <Form initialState={initialA}>
              <FieldConsumer />
            </Form>
          </Activity>
        </StrictMode>
      )
    }

    const screen = await render(<Harness />)
    await expect.element(screen.getByTestId('title-value')).toHaveTextContent('initial-a')

    await screen.getByTestId('edit-btn').click()
    await expect.element(screen.getByTestId('title-value')).toHaveTextContent('edited-value')

    // Hide then reveal to trigger reconnectPassiveEffects with the same initialState reference
    await screen.getByTestId('toggle-activity-btn').click()
    await screen.getByTestId('toggle-activity-btn').click()

    await expect.element(screen.getByTestId('title-value')).toHaveTextContent('edited-value')
  })

  it('replaces state when initialState changes while hidden in Activity', async () => {
    const initialA = makeState('initial-a')
    const initialB = makeState('initial-b')

    const Harness = () => {
      const [hidden, setHidden] = useState(false)
      const [initialState, setInitialState] = useState(initialA)
      return (
        <>
          <button
            data-testid="toggle-activity-btn"
            onClick={() => setHidden((h) => !h)}
            type="button"
          >
            Toggle
          </button>
          <button
            data-testid="swap-initial-btn"
            onClick={() => setInitialState(initialB)}
            type="button"
          >
            Swap
          </button>
          <Activity mode={hidden ? 'hidden' : 'visible'}>
            <Form initialState={initialState}>
              <FieldConsumer />
            </Form>
          </Activity>
        </>
      )
    }

    const screen = await render(<Harness />)
    await expect.element(screen.getByTestId('title-value')).toHaveTextContent('initial-a')

    await screen.getByTestId('toggle-activity-btn').click()
    await screen.getByTestId('swap-initial-btn').click()
    await screen.getByTestId('toggle-activity-btn').click()

    await expect.element(screen.getByTestId('title-value')).toHaveTextContent('initial-b')
  })

  it('applies initialState when transitioning from undefined to defined and resets after falsy cycle', async () => {
    const initialA = makeState('initial-a')

    const Harness = () => {
      const [initialState, setInitialState] = useState<ReturnType<typeof makeState> | undefined>(
        undefined,
      )
      return (
        <>
          <button data-testid="set-a-btn" onClick={() => setInitialState(initialA)} type="button">
            Set A
          </button>
          <button data-testid="clear-btn" onClick={() => setInitialState(undefined)} type="button">
            Clear
          </button>
          <Form initialState={initialState}>
            <FieldConsumer />
          </Form>
        </>
      )
    }

    const screen = await render(<Harness />)
    await expect.element(screen.getByTestId('title-value')).toHaveTextContent('')

    await screen.getByTestId('set-a-btn').click()
    await expect.element(screen.getByTestId('title-value')).toHaveTextContent('initial-a')

    await screen.getByTestId('edit-btn').click()
    await expect.element(screen.getByTestId('title-value')).toHaveTextContent('edited-value')

    await screen.getByTestId('clear-btn').click()
    await screen.getByTestId('set-a-btn').click()
    await expect.element(screen.getByTestId('title-value')).toHaveTextContent('initial-a')
  })
})
