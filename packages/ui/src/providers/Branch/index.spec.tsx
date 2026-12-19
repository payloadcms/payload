import { branchesCollectionSlug } from 'payload/shared'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { userEvent } from 'vitest/browser'
import { render } from 'vitest-browser-react'

import { navigationEventName } from '../../elements/LeaveWithoutSaving/confirmNavigation.js'
import { Link } from '../../elements/Link/index.js'
import { PayloadLink, RouterAdapterContext, useRouter } from '../RouterAdapter/index.js'

import { BranchProvider, useBranch, useBranchParam } from './index.js'

const state = vi.hoisted(() => ({
  mostRecentUpdate: undefined as
    | { doc: { name: string }; entitySlug: string; operation: string }
    | undefined,
  error: vi.fn(),
  push: vi.fn(),
  replace: vi.fn(),
  replaceState: vi.fn(),
  refresh: vi.fn(),
  setPreference: vi.fn().mockResolvedValue(undefined),
}))

vi.mock('sonner', () => ({ toast: { error: state.error } }))
vi.mock('../Translation/index.js', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))

vi.mock('../Config/index.js', () => ({
  useConfig: () => ({ config: { branching: { enabled: true }, routes: { admin: '/admin' } } }),
}))
vi.mock('../DocumentEvents/index.js', () => ({
  useDocumentEvents: () => ({ mostRecentUpdate: state.mostRecentUpdate }),
}))
vi.mock('../Preferences/index.js', () => ({
  usePreferences: () => ({ setPreference: state.setPreference }),
}))
vi.mock('../RouteTransition/index.js', () => ({
  useRouteTransition: () => ({ startRouteTransition: (callback: () => void) => callback() }),
}))

const originalURL = window.location.href

afterEach(() => {
  window.history.replaceState(null, '', originalURL)
  vi.unstubAllGlobals()
})

beforeEach(() => {
  vi.stubGlobal('process', { env: {} })
  window.history.replaceState(null, '', '/admin/collections/posts?locale=fr#details')
  state.mostRecentUpdate = undefined
  vi.clearAllMocks()
})

test('should replace an optimistic selection when the server branch changes', async () => {
  const screen = await render(<Fixture activeBranch="main" />)

  await screen.getByRole('button', { name: 'Switch branch' }).click()
  await expect.element(screen.getByRole('status')).toHaveTextContent('selected')

  await screen.rerender(<Fixture activeBranch="server-branch" />)

  await expect.element(screen.getByRole('status')).toHaveTextContent('server-branch')
})

test('should navigate to a created branch without saving a preference', async () => {
  const screen = await render(<Fixture activeBranch="main" />)

  state.mostRecentUpdate = {
    doc: { name: 'created-branch' },
    entitySlug: branchesCollectionSlug,
    operation: 'create',
  }
  await screen.rerender(<Fixture activeBranch="main" />)

  await expect.element(screen.getByRole('status')).toHaveTextContent('created-branch')
  expect(state.refresh).not.toHaveBeenCalled()
  await vi.waitFor(() =>
    expect(state.replace).toHaveBeenCalledWith(
      '/admin/collections/posts?locale=fr&branch=created-branch#details',
      { scroll: false },
    ),
  )

  await screen.rerender(<Fixture activeBranch="another-branch" />)
  expect(state.replace).toHaveBeenCalledOnce()
  expect(state.setPreference).not.toHaveBeenCalled()
})

test('should preserve the full create view redirect after selecting the new branch', async () => {
  window.history.replaceState(null, '', '/admin/collections/payload-branches/create')

  const screen = await render(<Fixture activeBranch="main" />)

  state.mostRecentUpdate = {
    doc: { name: 'New campaign' },
    entitySlug: branchesCollectionSlug,
    operation: 'create',
  }
  await screen.rerender(<Fixture activeBranch="main" />)

  await expect.element(screen.getByRole('status')).toHaveTextContent('New campaign')
  expect(state.setPreference).not.toHaveBeenCalled()
  expect(state.replace).not.toHaveBeenCalled()
})

function Fixture({ activeBranch }: { activeBranch: string }) {
  return (
    <RouterAdapterContext
      value={{
        Link: (props) => <a {...props} />,
        params: {},
        pathname: '/admin/collections/posts',
        router: {
          back: vi.fn(),
          push: state.push,
          refresh: state.refresh,
          replace: state.replace,
          replaceState: state.replaceState,
        },
        searchParams: new URLSearchParams(window.location.search),
      }}
    >
      <BranchProvider activeBranch={activeBranch} branches={[]}>
        <Consumer />
      </BranchProvider>
    </RouterAdapterContext>
  )
}

function Consumer() {
  const router = useRouter()
  const requestBranch = useBranchParam()
  const { activeBranch, setBranch } = useBranch()

  return (
    <>
      <div role="status">{activeBranch}</div>
      <span data-testid="request-branch">{requestBranch ?? 'main'}</span>
      <Link href="/admin/collections/posts/123?locale=fr#title">Open document</Link>
      <PayloadLink href="/admin/collections/pages" target="_blank">
        Open pages
      </PayloadLink>
      <button onClick={() => router.replace('?page=2')} type="button">
        Next page
      </button>
      <button onClick={() => router.replaceState('?limit=20')} type="button">
        Sync list query
      </button>
      <button onClick={() => setBranch('main')} type="button">
        Switch to main
      </button>
      <button onClick={() => setBranch('selected')} type="button">
        Switch branch
      </button>
    </>
  )
}

test('should leave the branch unchanged when navigation is cancelled', async () => {
  const screen = await render(<Fixture activeBranch="main" />)
  const cancel = (event: Event) => event.preventDefault()

  document.addEventListener(navigationEventName, cancel)
  try {
    await screen.getByRole('button', { name: 'Switch branch' }).click()
    await expect.element(screen.getByRole('status')).toHaveTextContent('main')
    expect(state.push).not.toHaveBeenCalled()
  } finally {
    document.removeEventListener(navigationEventName, cancel)
  }
})

test('should restore the rendered branch and report a failed navigation', async () => {
  state.push.mockRejectedValueOnce(new Error('Navigation failed'))
  const screen = await render(<Fixture activeBranch="main" />)

  await screen.getByRole('button', { name: 'Switch branch' }).click()

  await expect.element(screen.getByRole('status')).toHaveTextContent('main')
  expect(state.error).toHaveBeenCalledWith('error:unspecific')
  expect(state.refresh).not.toHaveBeenCalled()
})

test('should keep requests on the rendered branch until the refreshed server context arrives', async () => {
  const screen = await render(<Fixture activeBranch="original" />)

  await screen.getByRole('button', { name: 'Switch branch' }).click()
  await expect.element(screen.getByRole('status')).toHaveTextContent('selected')
  expect(state.push).toHaveBeenCalledOnce()
  await expect.element(screen.getByTestId('request-branch')).toHaveTextContent('original')

  await screen.rerender(<Fixture activeBranch="selected" />)
  await expect.element(screen.getByTestId('request-branch')).toHaveTextContent('selected')
})

test('should include the branch in link destinations and client navigation', async () => {
  const screen = await render(<Fixture activeBranch="campaign" />)
  const documentLink = screen.getByRole('link', { name: 'Open document' })

  await expect
    .element(documentLink)
    .toHaveAttribute('href', '/admin/collections/posts/123?locale=fr&branch=campaign#title')
  await expect
    .element(screen.getByRole('link', { name: 'Open pages' }))
    .toHaveAttribute('href', '/admin/collections/pages?branch=campaign')
  await documentLink.click()

  expect(state.push).toHaveBeenCalledWith(
    '/admin/collections/posts/123?locale=fr&branch=campaign#title',
    { scroll: undefined },
  )
})

test('should switch branches by URL without writing a preference', async () => {
  const screen = await render(<Fixture activeBranch="main" />)
  const button = screen.getByRole('button', { name: 'Switch branch' })

  button.element().focus()
  expect(state.push).not.toHaveBeenCalled()
  await userEvent.keyboard('{Enter}')
  await vi.waitFor(() =>
    expect(state.push).toHaveBeenCalledWith(
      '/admin/collections/posts?locale=fr&branch=selected#details',
      { scroll: false },
    ),
  )
  expect(state.setPreference).not.toHaveBeenCalled()
  await expect.element(button).toHaveFocus()
})

test('should remove the branch parameter when switching to main', async () => {
  window.history.replaceState(
    null,
    '',
    '/admin/collections/posts?branch=campaign&locale=fr#details',
  )
  const screen = await render(<Fixture activeBranch="campaign" />)

  await screen.getByRole('button', { name: 'Switch to main' }).click()
  await vi.waitFor(() =>
    expect(state.push).toHaveBeenCalledWith('/admin/collections/posts?locale=fr#details', {
      scroll: false,
    }),
  )

  expect(state.setPreference).not.toHaveBeenCalled()
  await screen.rerender(<Fixture activeBranch="main" />)
  await expect
    .element(screen.getByRole('link', { name: 'Open document' }))
    .toHaveAttribute('href', '/admin/collections/posts/123?locale=fr#title')
})

test('should preserve the branch when replacing list queries and synchronizing history', async () => {
  const screen = await render(<Fixture activeBranch="campaign" />)

  await screen.getByRole('button', { name: 'Next page' }).click()
  expect(state.replace).toHaveBeenCalledWith(
    '/admin/collections/posts?page=2&branch=campaign',
    undefined,
  )

  await screen.getByRole('button', { name: 'Sync list query' }).click()
  expect(state.replaceState).toHaveBeenCalledWith(
    '/admin/collections/posts?limit=20&branch=campaign',
  )
})
