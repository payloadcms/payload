import type { ClientCollectionConfig } from 'payload'
import type { ReactNode } from 'react'

import React from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, test, vi } from 'vitest'

import { HierarchyDeletionDialog } from './index.js'

const { locale, serverFunction } = vi.hoisted(() => ({
  locale: { code: 'en' },
  serverFunction: vi.fn(),
}))

vi.mock('../../providers/Locale/index.js', () => ({ useLocale: () => locale }))
vi.mock('../../providers/ServerFunctions/index.js', () => ({
  useServerFunctions: () => ({ serverFunction }),
}))
vi.mock('../../providers/Translation/index.js', () => ({
  useTranslation: () => ({ t: (key: string, args?: { title: string }) => args?.title ?? key }),
}))
vi.mock('../../providers/Config/index.js', () => ({
  useConfig: () => ({
    config: { collections: [pages, folders], routes: { admin: '/admin' } },
    getEntityConfig: () => pages,
  }),
}))
vi.mock('../Modal/index.js', () => ({
  useModal: () => ({ modalState: { delete: { openedOn: 1 } } }),
}))
vi.mock('../Dialog/context.js', () => ({ useDialogContext: () => ({ isConfirming: false }) }))
vi.mock('../Dialog/index.js', () => ({
  DialogCancel: () => null,
  DialogConfirm: ({ disabled }: { disabled: boolean }) => <button disabled={disabled} />,
  DialogHeader: ({ title }: { title: string }) => <h2>{title}</h2>,
  DialogModal: ({ children }: { children: ReactNode }) => children,
}))
vi.mock('../Switch/index.js', () => ({ Switch: () => null }))
vi.mock('../Button/index.js', () => ({ Button: () => null }))
vi.mock('../Link/index.js', () => ({
  Link: ({ children }: { children: ReactNode }) => <a>{children}</a>,
}))
vi.mock('../../views/List/getDocumentListItemURL.js', () => ({ getDocumentListItemURL: () => '#' }))

// The dialog only needs this subset of the sanitized client config.
const pages = { slug: 'pages', labels: { singular: 'Page' }, trash: true } as ClientCollectionConfig
const hierarchy = {
  admin: { injectSidebarTab: false, treeLimit: 25, useHeaderButton: false },
  allowHasMany: false,
  collectionSpecific: false,
  parentFieldName: 'parent',
  slugPathFieldName: 'slugPath',
  titlePathFieldName: 'titlePath',
} as const
const folders: ClientCollectionConfig = {
  ...pages,
  slug: 'folders',
  hierarchy: {
    ...hierarchy,
    relatedCollections: { pages: { fieldName: 'folder', hasMany: false } },
  },
  labels: { plural: 'Folders', singular: 'Folder' },
  trash: false,
}

function response(title: string) {
  const page = {
    id: 1,
    children: [],
    collectionSlug: 'pages',
    hasMoreChildren: false,
    isTrashed: false,
    title,
  }
  return {
    modes: {
      permanent: { status: 'ready', items: [{ ...page, action: 'delete' }] },
      trash: { status: 'ready', items: [{ ...page, action: 'trash' }] },
    },
  }
}

function mountDialog(collections: ClientCollectionConfig[]) {
  const container = document.createElement('div')
  const root = createRoot(container)
  const render = (permanentlyDelete = false) =>
    flushSync(() =>
      root.render(
        <HierarchyDeletionDialog
          bulk
          collections={collections}
          hasDeletePermission
          hasTrashPermission
          isOpen
          modalSlug="delete"
          onConfirm={() => {}}
          permanentlyDelete={permanentlyDelete}
          selections={Object.fromEntries(collections.map(({ slug }) => [slug, { ids: [1] }]))}
        />,
      ),
    )
  render()
  return { container, render, unmount: () => root.unmount() }
}

afterEach(() => {
  serverFunction.mockReset()
  locale.code = 'en'
})

test('qualifies Trash without requiring a visible assignment to a permanently deleted folder', async () => {
  serverFunction.mockResolvedValue(response('Page'))
  const { container, render, unmount } = mountDialog([pages, folders])
  try {
    const action = () => container.querySelector('.hierarchy-deletion-warning__action')?.textContent
    await vi.waitFor(() => expect(container.querySelector('button')?.disabled).toBe(false))
    expect(action()).toBe('hierarchy:permanentDeletionRisk')
    expect(container.querySelector('[role="status"]')?.textContent).toContain(
      'hierarchy:permanentDeletionRisk',
    )
    expect(container.querySelectorAll('a')).toHaveLength(1)
    render(true)
    expect(action()).toBe('general:permanentlyDelete')
    expect(container.textContent).not.toContain('hierarchy:permanentDeletionRisk')
    expect(serverFunction).toHaveBeenCalledTimes(1)
  } finally {
    unmount()
  }
})

test('keeps the Trash label when the only possible assignment is multi-value', async () => {
  const tags: ClientCollectionConfig = {
    ...pages,
    slug: 'tags',
    hierarchy: {
      ...hierarchy,
      relatedCollections: { pages: { fieldName: 'tags', hasMany: true } },
    },
    trash: false,
  }
  serverFunction.mockResolvedValue(response('Page'))
  const { container, unmount } = mountDialog([tags, pages])
  try {
    await vi.waitFor(() => expect(container.querySelector('button')?.disabled).toBe(false))
    expect(container.querySelector('.hierarchy-deletion-warning__action')?.textContent).toBe(
      'general:trash',
    )
    expect(container.textContent).not.toContain('hierarchy:permanentDeletionRisk')
  } finally {
    unmount()
  }
})

test('disables confirmation and drops the old title and tree while the locale refreshes', async () => {
  serverFunction.mockResolvedValueOnce(response('Home')).mockResolvedValueOnce(response('Inicio'))
  const { container, render, unmount } = mountDialog([pages])
  try {
    const confirm = () => container.querySelector('button')
    await vi.waitFor(() => expect(container.querySelector('h2')?.textContent).toBe('Home'))
    expect(container.querySelector('a')?.textContent).toBe('Home')
    expect(container.textContent).not.toContain('hierarchy:permanentDeletionRisk')
    locale.code = 'es'
    render()
    expect(confirm()?.disabled).toBe(true)
    expect(container.textContent).not.toContain('Home')
    await vi.waitFor(() => expect(container.querySelector('h2')?.textContent).toBe('Inicio'))
    expect(container.querySelector('a')?.textContent).toBe('Inicio')
    expect(confirm()?.disabled).toBe(false)
  } finally {
    unmount()
  }
})
