import type { NavPreferences } from 'payload'

import { PREFERENCE_KEYS } from 'payload/shared'
import { beforeEach, expect, test, vi } from 'vitest'
import { render } from 'vitest-browser-react'

import { NavGroup } from './index.js'

const mocks = vi.hoisted(() => ({
  cache: { current: undefined as NavPreferences | undefined },
  getPreference: vi.fn(),
  setPreference: vi.fn(),
}))

vi.mock('../../providers/Preferences/index.js', () => ({
  usePreferences: () => ({
    getPreference: mocks.getPreference,
    setPreference: mocks.setPreference,
  }),
}))

vi.mock('../Nav/context.js', () => ({
  useNav: () => ({ navOpen: true }),
}))

beforeEach(() => {
  mocks.cache.current = undefined
  mocks.getPreference.mockReset().mockImplementation(async () => mocks.cache.current)
  mocks.setPreference.mockReset().mockImplementation(async (_key: string, value) => {
    // mirror the provider's merge=true path: the tab's cache holds the merged
    // value as soon as the batched write is applied, before the POST commits
    const current = mocks.cache.current ?? {}
    mocks.cache.current = {
      ...current,
      ...value,
      groups: { ...(current.groups ?? {}), ...(value?.groups ?? {}) },
    }
  })
})

test('keeps a just-collapsed group collapsed when the server renders from a stale preference', async () => {
  // first mount: the group is open and the user collapses it
  const screen = await render(
    <NavGroup isOpen={true} label="Content">
      <a href="/admin/collections/posts">Posts</a>
    </NavGroup>,
  )

  const toggle = screen.getByRole('button', { name: 'Content' })
  await expect.element(toggle).toHaveAttribute('aria-expanded', 'true')

  await toggle.click()
  await expect.element(toggle).toHaveAttribute('aria-expanded', 'false')
  expect(mocks.setPreference).toHaveBeenCalledWith(
    PREFERENCE_KEYS.NAV,
    { groups: { Content: { open: false } } },
    true,
  )

  // client navigation: the server re-renders the sidebar from the preference
  // row before the batched write commits, so the prop says open again.
  // the key change forces a remount, like the fresh server render does.
  await screen.rerender(
    <NavGroup isOpen={true} key="after-navigation" label="Content">
      <a href="/admin/collections/posts">Posts</a>
    </NavGroup>,
  )

  await expect.element(toggle).toHaveAttribute('aria-expanded', 'false')
  expect(document.querySelector('.nav-group__content')).toBeNull()
})

test('keeps a just-expanded group expanded when the server renders from a stale preference', async () => {
  const screen = await render(
    <NavGroup isOpen={false} label="Content">
      <a href="/admin/collections/posts">Posts</a>
    </NavGroup>,
  )

  const toggle = screen.getByRole('button', { name: 'Content' })
  await expect.element(toggle).toHaveAttribute('aria-expanded', 'false')

  await toggle.click()
  await expect.element(toggle).toHaveAttribute('aria-expanded', 'true')

  await screen.rerender(
    <NavGroup isOpen={false} key="after-navigation" label="Content">
      <a href="/admin/collections/posts">Posts</a>
    </NavGroup>,
  )

  await expect.element(toggle).toHaveAttribute('aria-expanded', 'true')
  expect(document.querySelector('.nav-group__content')).not.toBeNull()
})

test('uses the server-provided state when the preferences cache has no entry for the group', async () => {
  mocks.cache.current = {}

  const screen = await render(
    <NavGroup isOpen={false} label="Content">
      <a href="/admin/collections/posts">Posts</a>
    </NavGroup>,
  )

  const toggle = screen.getByRole('button', { name: 'Content' })
  await vi.waitFor(() => expect(mocks.getPreference).toHaveBeenCalled())
  await expect.element(toggle).toHaveAttribute('aria-expanded', 'false')
})

test('toggle flips the group and persists the preference', async () => {
  const screen = await render(
    <NavGroup isOpen={true} label="Content">
      <a href="/admin/collections/posts">Posts</a>
    </NavGroup>,
  )

  const toggle = screen.getByRole('button', { name: 'Content' })

  await toggle.click()
  await expect.element(toggle).toHaveAttribute('aria-expanded', 'false')
  expect(mocks.setPreference).toHaveBeenCalledWith(
    PREFERENCE_KEYS.NAV,
    { groups: { Content: { open: false } } },
    true,
  )

  await toggle.click()
  await expect.element(toggle).toHaveAttribute('aria-expanded', 'true')
  expect(mocks.setPreference).toHaveBeenLastCalledWith(
    PREFERENCE_KEYS.NAV,
    { groups: { Content: { open: true } } },
    true,
  )
})
