import { describe, expect, it } from 'vitest'

import { getSearchWithListQuery, shouldUpdateListQueryURL } from './getSearchWithListQuery.js'

describe('getSearchWithListQuery', () => {
  it('should preserve route parameters while replacing list-owned parameters', () => {
    const search = getSearchWithListQuery({
      currentSearch: '?view=hierarchy&locale=fr&page=4&sort=title',
      query: {
        limit: 20,
        page: 2,
        sort: '-updatedAt',
      },
    })

    expect(search).toBe('?view=hierarchy&locale=fr&limit=20&page=2&sort=-updatedAt')
  })

  it('should remove stale list-owned parameters omitted from the resolved query', () => {
    const search = getSearchWithListQuery({
      currentSearch: '?view=all&groupBy=organization&page=3',
      query: {
        limit: 10,
      },
    })

    expect(search).toBe('?view=all&limit=10')
  })

  it('should update explicit custom refinements without replacing unrelated custom parameters', () => {
    const search = getSearchWithListQuery({
      currentSearch: '?view=all&tab=featured&scope=published',
      query: {
        scope: 'draft',
      },
      updatedQuery: {
        scope: 'draft',
      },
    })

    expect(search).toBe('?view=all&tab=featured&scope=draft')
  })

  it('should serialize structured list parameters for the URL', () => {
    const search = getSearchWithListQuery({
      currentSearch: '?view=all',
      query: {
        columns: ['title', 'updatedAt'],
        queryByGroup: {
          organization: {
            page: 2,
          },
        },
      },
    })

    expect(search).toBe(
      '?view=all&columns=%5B%22title%22%2C%22updatedAt%22%5D&queryByGroup=%7B%22organization%22%3A%7B%22page%22%3A2%7D%7D',
    )
  })
})

describe('shouldUpdateListQueryURL', () => {
  const currentSearch = '?limit=10&sort=title'
  const search = getSearchWithListQuery({
    currentSearch,
    query: { limit: 10, sort: 'title' },
  })

  it('should update when the target differs from the URL', () => {
    expect(
      shouldUpdateListQueryURL({
        currentSearch,
        query: { limit: 10, sort: 'title' },
        search: '?limit=10&sort=-title',
      }),
    ).toBe(true)
  })

  it('should not update when the URL and the query already match the target', () => {
    expect(
      shouldUpdateListQueryURL({
        currentSearch,
        query: { limit: 10, sort: 'title' },
        search,
      }),
    ).toBe(false)
  })

  it('should update when the URL matches the target but an earlier navigation is still pending', () => {
    // The URL has not caught up with the previous request yet, so a change back
    // to the URL's current value still has to be sent.
    expect(
      shouldUpdateListQueryURL({
        currentSearch,
        query: { limit: 10, sort: '-title' },
        search,
      }),
    ).toBe(true)
  })
})
