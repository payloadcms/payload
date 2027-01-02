import type { ListQuery } from 'payload'

import * as qs from 'qs-esm'

import { parseSearchParams } from '../../utilities/parseSearchParams.js'

type ListURLQuery = Pick<
  ListQuery,
  'columns' | 'groupBy' | 'limit' | 'page' | 'preset' | 'queryByGroup' | 'search' | 'sort' | 'where'
>

const listURLQueryKeys = [
  'columns',
  'groupBy',
  'limit',
  'page',
  'preset',
  'queryByGroup',
  'search',
  'sort',
  'where',
] as const satisfies ReadonlyArray<keyof ListURLQuery>

export const getSearchWithListQuery = ({
  currentSearch,
  query,
  updatedQuery,
}: {
  currentSearch: string
  query: ListQuery
  updatedQuery?: ListQuery
}): string => {
  // Server-resolved queries can contain route parameters. Core list keys are always owned here,
  // while custom keys are only owned when a refinement explicitly updates them.
  const keysToUpdate = new Set<string>([...listURLQueryKeys, ...Object.keys(updatedQuery ?? {})])
  const currentURLQuery = parseSearchParams(new URLSearchParams(currentSearch))
  const unchangedQuery = Object.fromEntries(
    Object.entries(currentURLQuery).filter(([key]) => !keysToUpdate.has(key)),
  )
  const listQuery = Object.fromEntries(
    Object.entries(query).filter(([key]) => keysToUpdate.has(key)),
  )

  return `?${qs.stringify({
    ...unchangedQuery,
    ...listQuery,
    columns: JSON.stringify(query.columns),
    queryByGroup: JSON.stringify(query.queryByGroup),
  })}`
}

/**
 * `currentSearch` only reflects the last committed navigation, so while a
 * `router.replace` is in flight it can still hold an older query. Comparing
 * against the query we last asked for as well keeps a change back to that older
 * value from being dropped as a no-op.
 */
export const shouldUpdateListQueryURL = ({
  currentSearch,
  query,
  search,
  updatedQuery,
}: {
  currentSearch: string
  query: ListQuery
  search: string
  updatedQuery?: ListQuery
}): boolean => {
  if (currentSearch !== search) {
    return true
  }

  return getSearchWithListQuery({ currentSearch, query, updatedQuery }) !== search
}
