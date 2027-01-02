import type { LinkAdapterProps, RouterAdapterRouter } from 'payload'

import { expect, test, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { render } from 'vitest-browser-react'

import { RouterAdapterContext } from '../../providers/RouterAdapter/index.js'
import { DocumentCard } from './index.js'

test('should use the href as a full-card link when selection is unavailable', async () => {
  const push = vi.fn()
  const router: RouterAdapterRouter = {
    back: vi.fn(),
    push,
    refresh: vi.fn(),
    replace: vi.fn(),
  }
  const TestLink = ({ href, ...props }: LinkAdapterProps) => <a href={href} {...props} />

  const screen = await render(
    <RouterAdapterContext
      value={{
        Link: TestLink,
        params: {},
        pathname: '/',
        router,
        searchParams: new URLSearchParams(),
      }}
    >
      <DocumentCard href="/documents/1" placeholder="Preview" title="Example document" />
    </RouterAdapterContext>,
  )

  const cardElement = document.querySelector<HTMLElement>('.document-card')
  const card = page.elementLocator(cardElement!)
  const link = screen.getByRole('link', { name: 'Example document' })

  await expect.element(link).toHaveAttribute('href', '/documents/1')
  await expect.element(card).not.toHaveAttribute('role')
  await card.click({ position: { x: 10, y: 10 } })
  expect(push).toHaveBeenCalledWith('/documents/1', { scroll: undefined })
})

test('should keep nested actions interactive on an href-only card', async () => {
  const edit = vi.fn()
  const push = vi.fn()
  const router: RouterAdapterRouter = {
    back: vi.fn(),
    push,
    refresh: vi.fn(),
    replace: vi.fn(),
  }
  const TestLink = ({ href, ...props }: LinkAdapterProps) => <a href={href} {...props} />

  const screen = await render(
    <RouterAdapterContext
      value={{
        Link: TestLink,
        params: {},
        pathname: '/',
        router,
        searchParams: new URLSearchParams(),
      }}
    >
      <DocumentCard href="/documents/1" placeholder="Preview" title="Example document">
        <button onClick={edit} type="button">
          Edit
        </button>
      </DocumentCard>
    </RouterAdapterContext>,
  )

  await screen.getByRole('button', { name: 'Edit' }).click()
  expect(edit).toHaveBeenCalledOnce()
  expect(push).not.toHaveBeenCalled()
})

test('should keep selection available without navigating when the href is null', async () => {
  const onSelect = vi.fn()
  const push = vi.fn()
  const TestLink = ({ href, ...props }: LinkAdapterProps) => <a href={href} {...props} />

  const screen = await render(
    <RouterAdapterContext
      value={{
        Link: TestLink,
        params: {},
        pathname: '/',
        router: { back: vi.fn(), push, refresh: vi.fn(), replace: vi.fn() },
        searchParams: new URLSearchParams(),
      }}
    >
      <DocumentCard href={null} onSelect={onSelect} title="Example document" />
    </RouterAdapterContext>,
  )
  const card = screen.getByRole('button', { name: 'Example document' })

  expect(document.querySelector('.document-card a')).toBeNull()
  await card.click()
  expect(onSelect).toHaveBeenCalledOnce()
  await userEvent.keyboard('{Enter}')
  expect(onSelect).toHaveBeenCalledTimes(2)
  await userEvent.keyboard(' ')
  expect(onSelect).toHaveBeenCalledTimes(3)
  await card.dblClick()
  expect(push).not.toHaveBeenCalled()
})

test('should show the placeholder when the thumbnail fails to load', async () => {
  const push = vi.fn()
  const router: RouterAdapterRouter = {
    back: vi.fn(),
    push,
    refresh: vi.fn(),
    replace: vi.fn(),
  }
  const TestLink = ({ href, ...props }: LinkAdapterProps) => <a href={href} {...props} />

  const screen = await render(
    <RouterAdapterContext
      value={{
        Link: TestLink,
        params: {},
        pathname: '/',
        router,
        searchParams: new URLSearchParams(),
      }}
    >
      <DocumentCard
        href="/documents/1"
        placeholder={<span data-testid="thumbnail-placeholder">File placeholder</span>}
        thumbnail={{ src: '/broken-thumbnail.jpg' }}
        title="Example document"
      />
    </RouterAdapterContext>,
  )

  document
    .querySelector('.document-card__thumbnail')
    ?.dispatchEvent(new Event('error', { bubbles: true }))

  await expect.element(screen.getByTestId('thumbnail-placeholder')).toBeInTheDocument()
  expect(document.querySelector('img.document-card__thumbnail')).toBeNull()
  expect(document.querySelector('.document-card__thumbnail--empty')).not.toBeNull()
})

test('should show the placeholder when the thumbnail already failed before hydration', async () => {
  const complete = vi.spyOn(HTMLImageElement.prototype, 'complete', 'get').mockReturnValue(true)
  const naturalWidth = vi
    .spyOn(HTMLImageElement.prototype, 'naturalWidth', 'get')
    .mockReturnValue(0)
  const push = vi.fn()
  const router: RouterAdapterRouter = {
    back: vi.fn(),
    push,
    refresh: vi.fn(),
    replace: vi.fn(),
  }
  const TestLink = ({ href, ...props }: LinkAdapterProps) => <a href={href} {...props} />

  try {
    const screen = await render(
      <RouterAdapterContext
        value={{
          Link: TestLink,
          params: {},
          pathname: '/',
          router,
          searchParams: new URLSearchParams(),
        }}
      >
        <DocumentCard
          href="/documents/1"
          placeholder={<span data-testid="thumbnail-placeholder">File placeholder</span>}
          thumbnail={{ src: '/broken-thumbnail.jpg' }}
          title="Example document"
        />
      </RouterAdapterContext>,
    )

    await expect.element(screen.getByTestId('thumbnail-placeholder')).toBeInTheDocument()
    expect(document.querySelector('img.document-card__thumbnail')).toBeNull()
  } finally {
    complete.mockRestore()
    naturalWidth.mockRestore()
  }
})

test('should render the thumbnail again when its src changes after a failure', async () => {
  const push = vi.fn()
  const router: RouterAdapterRouter = {
    back: vi.fn(),
    push,
    refresh: vi.fn(),
    replace: vi.fn(),
  }
  const TestLink = ({ href, ...props }: LinkAdapterProps) => <a href={href} {...props} />

  const renderCard = (src: string) => (
    <RouterAdapterContext
      value={{
        Link: TestLink,
        params: {},
        pathname: '/',
        router,
        searchParams: new URLSearchParams(),
      }}
    >
      <DocumentCard
        href="/documents/1"
        placeholder={<span data-testid="thumbnail-placeholder">File placeholder</span>}
        thumbnail={{ alt: 'Document thumbnail', src }}
        title="Example document"
      />
    </RouterAdapterContext>
  )

  const screen = await render(renderCard('/broken-thumbnail.jpg'))

  document
    .querySelector('.document-card__thumbnail')
    ?.dispatchEvent(new Event('error', { bubbles: true }))

  await expect.element(screen.getByTestId('thumbnail-placeholder')).toBeInTheDocument()

  await screen.rerender(
    renderCard(
      'data:image/svg+xml,%3Csvg xmlns=%27http://www.w3.org/2000/svg%27 width=%271%27 height=%271%27%3E%3C/svg%3E',
    ),
  )

  await expect.element(screen.getByRole('img', { name: 'Document thumbnail' })).toBeInTheDocument()
  expect(document.querySelector('.document-card__thumbnail--empty')).toBeNull()

  await screen.rerender(renderCard('/broken-thumbnail.jpg'))

  expect(document.querySelector('img.document-card__thumbnail')).not.toBeNull()
  expect(document.querySelector('.document-card__thumbnail--empty')).toBeNull()
})
