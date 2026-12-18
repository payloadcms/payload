import type { HierarchyViewData, LinkAdapterProps } from 'payload'
import type { ReactNode } from 'react'

import { en } from '@payloadcms/translations/languages/en'
import { userEvent } from 'vitest/browser'
import { expect, test, vi } from 'vitest'
import { render } from 'vitest-browser-react'

import {
  DocumentSelectionProvider,
  useDocumentSelection,
} from '../../../providers/DocumentSelection/index.js'
import { RouterAdapterContext } from '../../../providers/RouterAdapter/index.js'
import { TranslationProvider } from '../../../providers/Translation/index.js'
import { HierarchyTable } from './index.js'

vi.mock('../../../providers/ServerFunctions/index.js', () => ({
  useServerFunctions: () => ({ serverFunction: vi.fn() }),
}))

vi.mock('../../../providers/Config/index.js', () => ({
  useConfig: () => ({
    config: { routes: { admin: '/admin', api: '/api' }, serverURL: 'http://localhost:3000' },
    getEntityConfig: ({ collectionSlug }: { collectionSlug: string }) => ({
      slug: collectionSlug,
      admin: { useAsTitle: 'title' },
      fields: [],
      labels: { plural: collectionSlug === 'pages' ? 'Pages' : 'Folders' },
    }),
  }),
}))

const TestLink = ({ href, ...props }: LinkAdapterProps) => <a href={href} {...props} />

test.beforeEach(() => {
  vi.stubGlobal('process', { env: {} })
})
test.afterEach(() => {
  vi.unstubAllGlobals()
})

const docs: NonNullable<HierarchyViewData['joinedDocuments']>['docs'] = [
  {
    id: 'custom',
    _collectionSlug: 'pages',
    _documentURL: '/campaigns/spring',
    title: 'Spring campaign',
  },
  { id: 'disabled', _collectionSlug: 'pages', _documentURL: null, title: 'No navigation' },
]
const collectionData = { pages: { docs } }

function TestProviders({ children }: { children: ReactNode }) {
  return (
    <RouterAdapterContext
      value={{
        Link: TestLink,
        params: {},
        pathname: '/',
        router: { back: vi.fn(), push: vi.fn(), refresh: vi.fn(), replace: vi.fn() },
        searchParams: new URLSearchParams(),
      }}
    >
      <TranslationProvider
        dateFNSKey="en-US"
        fallbackLang="en"
        language="en"
        languageOptions={[{ label: 'English', value: 'en' }]}
        translations={en.translations}
      >
        {children}
      </TranslationProvider>
    </RouterAdapterContext>
  )
}

function SelectionSummary() {
  const { getSelectionsWithMetadata } = useDocumentSelection()
  const selected = Object.values(getSelectionsWithMetadata()).flatMap(({ selections }) =>
    selections.map(({ id, metadata }) => [id, ...(metadata.allowedCollections ?? [])].join(' ')),
  )
  return <output>{selected.join(', ')}</output>
}

test.each(['table', 'grid'] as const)(
  'should honor custom and disabled links while preserving selection in the %s layout',
  async (layout) => {
    const screen = await render(
      <TestProviders>
        {' '}
        <DocumentSelectionProvider collectionData={collectionData}>
          <HierarchyTable
            collectionSlug="folders"
            hierarchyLabel="Folders"
            joinedDocuments={{ docs, hasNextPage: false, page: 1, totalDocs: docs.length }}
            layout={layout}
            parentId="marketing"
            relatedGroups={[]}
          />
        </DocumentSelectionProvider>
      </TestProviders>,
    )

    await expect
      .element(screen.getByRole('link', { name: 'Spring campaign', exact: true }))
      .toHaveAttribute('href', '/campaigns/spring')
    await expect
      .element(screen.getByRole('link', { name: 'No navigation', exact: true }))
      .not.toBeInTheDocument()
    const selection =
      layout === 'table'
        ? screen.getByRole('checkbox', { name: 'Select Pages: No navigation' })
        : screen.getByRole('button', { name: 'No navigation', exact: true })

    selection.element().focus()
    await userEvent.keyboard(' ')
    if (layout === 'table') {
      await expect.element(selection).toBeChecked()
    } else {
      await expect.element(selection).toHaveAttribute('aria-pressed', 'true')
    }
    await expect.element(selection).toHaveFocus()
  },
)

test('toggles unlocked rows together and disables Select all when every row is locked', async () => {
  const locked = { ...docs[0], _isLocked: true, _userEditing: { id: 'another-user' } }
  const table = (rows: typeof docs) => (
    <TestProviders>
      <DocumentSelectionProvider collectionData={{ pages: { docs: rows } }}>
        <HierarchyTable
          collectionSlug="folders"
          hierarchyLabel="Folders"
          parentId="marketing"
          joinedDocuments={{ docs: rows, hasNextPage: false, page: 1, totalDocs: rows.length }}
          relatedGroups={[]}
        />
      </DocumentSelectionProvider>
    </TestProviders>
  )
  const screen = await render(table([locked, docs[1]]))
  const all = screen.getByRole('checkbox', { name: 'Select all rows' })
  const row = screen.getByRole('checkbox', { name: 'Select Pages: No navigation' })
  all.element().focus()
  await userEvent.keyboard(' ')
  await expect.element(row).toBeChecked()
  await expect.element(all).toBeChecked()
  await userEvent.keyboard(' ')
  await expect.element(row).not.toBeChecked()
  await screen.rerender(table([locked]))
  await expect.element(all).toBeDisabled()
})

test('refreshes restrictions for a selected folder without losing its selection', async () => {
  const table = (allowedCollections: string[]) => {
    const folders = [
      {
        id: 'folder',
        _collectionSlug: 'folders',
        title: 'Campaigns',
        _allowedCollections: allowedCollections,
      },
    ]
    return (
      <TestProviders>
        <DocumentSelectionProvider
          collectionData={{
            folders: { docs: folders, getMetadata: () => ({ allowedCollections }) },
          }}
          preserveSelectionWithinScope="marketing"
        >
          <HierarchyTable
            collectionSlug="folders"
            hierarchyLabel="Folders"
            parentId="marketing"
            joinedDocuments={{ docs: folders, hasNextPage: false, page: 1, totalDocs: 1 }}
            relatedGroups={[]}
          />
          <SelectionSummary />
        </DocumentSelectionProvider>
      </TestProviders>
    )
  }
  const screen = await render(table(['pages']))
  await screen.getByRole('checkbox', { name: 'Select all rows' }).click()
  const summary = screen.getByRole('status')
  await expect.element(summary).toHaveTextContent('folder pages')
  await screen.rerender(table(['posts']))
  await expect.element(summary).toHaveTextContent('folder posts')
  await screen.rerender(table([]))
  await expect.element(summary).toHaveTextContent('folder')
})
