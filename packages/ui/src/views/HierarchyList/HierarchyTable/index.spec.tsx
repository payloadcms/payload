import type { HierarchyViewData, LinkAdapterProps } from 'payload'

import { en } from '@payloadcms/translations/languages/en'
import { userEvent } from 'vitest/browser'
import { expect, test, vi } from 'vitest'
import { render } from 'vitest-browser-react'

import { DocumentSelectionProvider } from '../../../providers/DocumentSelection/index.js'
import { RouterAdapterContext } from '../../../providers/RouterAdapter/index.js'
import { TranslationProvider } from '../../../providers/Translation/index.js'
import { HierarchyTable } from './index.js'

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

test.each(['table', 'grid'] as const)(
  'should honor custom and disabled links while preserving selection in the %s layout',
  async (layout) => {
    const screen = await render(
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
        </TranslationProvider>
      </RouterAdapterContext>,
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
