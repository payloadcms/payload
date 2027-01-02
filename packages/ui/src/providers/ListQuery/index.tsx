'use client'
import type { ListQuery, Where } from 'payload'

import { dequal } from 'dequal/lite'
import { transformWhereQuery, validateWhereQuery } from 'payload/shared'
import * as qs from 'qs-esm'
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import type { IListQueryContext, ListQueryProps } from './types.js'

import { useListDrawerContext } from '../../elements/ListDrawer/Provider.js'
import { useEffectEvent } from '../../hooks/useEffectEvent.js'
import { useRouteTransition } from '../../providers/RouteTransition/index.js'
import { parseSearchParams } from '../../utilities/parseSearchParams.js'
import { useRouter, useSearchParams } from '../RouterAdapter/index.js'
import { ListQueryContext, ListQueryModifiedContext } from './context.js'
import { getSearchWithListQuery, shouldUpdateListQueryURL } from './getSearchWithListQuery.js'
import { mergeQuery } from './mergeQuery.js'
import { sanitizeQuery } from './sanitizeQuery.js'

export { useListQuery } from './context.js'

export const ListQueryProvider: React.FC<ListQueryProps> = ({
  baseFilter,
  children,
  collectionSlug,
  data,
  modifySearchParams,
  onQueryChange: onQueryChangeFromProps,
  orderableFieldName,
  query: queryFromProps,
}) => {
  // TODO: Investigate if this is still needed
  'use no memo'

  const router = useRouter()
  const rawSearchParams = useSearchParams()
  const { isTransitioning, startRouteTransition } = useRouteTransition()
  const [modified, setModified] = useState(false)
  const contextRef = useRef({} as IListQueryContext)
  contextRef.current.modified = modified

  const { onQueryChange: onQueryChangeFromContext } = useListDrawerContext()
  const onQueryChange = onQueryChangeFromContext || onQueryChangeFromProps

  const queryFromURL = useMemo<ListQuery>(
    () => sanitizeQuery(parseSearchParams(rawSearchParams)),
    [rawSearchParams],
  )

  const [query, setQuery] = useState<ListQuery>(() => {
    if (modifySearchParams) {
      return queryFromProps ? sanitizeQuery(queryFromProps) : queryFromURL
    } else {
      return {
        limit: queryFromProps.limit,
        sort: queryFromProps.sort,
      }
    }
  })

  const [searchInput, setSearchInput] = useState(query?.search || '')

  // The URL only reflects the last committed navigation, so remember the query
  // we last requested. Two refinements in one pass then cannot drop the second
  // change as a no-op against a stale URL.
  const requestedQueryRef = useRef<ListQuery>(query)

  const refineListData = useCallback(
    async (incomingQuery: ListQuery, modified?: boolean) => {
      setModified(modified ?? true)

      const newQuery = mergeQuery(query, incomingQuery, {
        defaults: {
          limit: queryFromProps.limit,
          sort: queryFromProps.sort,
        },
      })

      let pendingUpdate: Promise<unknown> | void = undefined

      if (modifySearchParams) {
        const search = getSearchWithListQuery({
          currentSearch: window.location.search,
          query: newQuery,
          updatedQuery: incomingQuery,
        })
        if (
          shouldUpdateListQueryURL({
            currentSearch: window.location.search,
            query: requestedQueryRef.current,
            search,
            updatedQuery: incomingQuery,
          })
        ) {
          pendingUpdate = startRouteTransition(() => router.replace(search, { scroll: false }))
        }
      } else if (typeof onQueryChange === 'function') {
        pendingUpdate = onQueryChange(newQuery)
      }

      setQuery(newQuery)
      requestedQueryRef.current = newQuery
      await pendingUpdate
    },
    [
      query,
      queryFromProps.limit,
      queryFromProps.sort,
      modifySearchParams,
      onQueryChange,
      startRouteTransition,
      router,
    ],
  )

  const handlePageChange = useCallback(
    async (arg: number) => {
      await refineListData({ page: arg })
    },
    [refineListData],
  )

  const handlePerPageChange = React.useCallback(
    async (arg: number) => {
      await refineListData({ limit: arg, page: 1 })
    },
    [refineListData],
  )

  const handleSearchChange = useCallback(
    async (arg: string) => {
      const search = arg === '' ? undefined : arg
      await refineListData({ search })
    },
    [refineListData],
  )

  const handleSortChange = useCallback(
    async (sort: string) => {
      await refineListData({ sort })
    },
    [refineListData],
  )

  const handleWhereChange = useCallback(
    async (where: Where) => {
      await refineListData({ where })
    },
    [refineListData],
  )

  /**
   * The server component may pass props to this client component, e.g. from
   * fetching the query from preferences.
   * This effect is responsible for syncing the props back to the URL, without
   * triggering a re-render.
   */
  const syncPropsToURL = useEffectEvent(() => {
    // URL serialization omits empty draft conditions and compacts their array indexes.
    // Preserve those rows on an equivalent server echo so the focused input stays mounted.
    const shouldKeepDraftFilters = dequal(
      qs.parse(qs.stringify({ where: query?.where }), { depth: 10 }),
      qs.parse(qs.stringify({ where: queryFromProps?.where }), { depth: 10 }),
    )
    const newQuery = sanitizeQuery({
      ...(query || {}),
      ...(queryFromProps || {}),
      ...(shouldKeepDraftFilters ? { where: query?.where } : {}),
    })

    const search = getSearchWithListQuery({
      currentSearch: window.location.search,
      query: newQuery,
    })

    const urlMatches = window.location.search === search
    // An older server response can arrive while a newer query is still in flight.
    if (urlMatches && isTransitioning) {
      return
    }

    requestedQueryRef.current = newQuery
    if (!dequal(query, newQuery)) {
      setQuery(newQuery)
    }

    if (!urlMatches) {
      // Important: do not use router.replace here to avoid re-rendering.
      // Go through the adapter's replaceState so routers that observe history
      // mutations (e.g. TanStack) don't re-run their loader and double-load the
      // view. Falls back to the native call for adapters that don't implement it.
      if (router.replaceState) {
        router.replaceState(search)
      } else {
        window.history.replaceState(null, '', search)
      }
    }
  })

  // If `query` is updated externally, update the local state
  // E.g. when HMR runs, these properties may be different
  useEffect(() => {
    if (modifySearchParams && queryFromProps) {
      syncPropsToURL()
    }
  }, [modifySearchParams, queryFromProps])

  const hasActiveFilters = useMemo(() => {
    if (!query?.where) {
      return false
    }

    // Normalize flat/invalid where queries (e.g. `{ title: { equals } }`) into the
    // `or/and` structure so they are detected the same way the WhereBuilder reads them.
    const normalizedWhere = validateWhereQuery(query.where)
      ? query.where
      : transformWhereQuery(query.where)

    return (normalizedWhere.or ?? []).some((orGroup) =>
      (orGroup.and ?? []).some((andGroup) => {
        const field = Object.keys(andGroup)[0]
        if (!field) {
          return false
        }
        const operatorObj = andGroup[field]
        if (!operatorObj || typeof operatorObj !== 'object') {
          return false
        }
        const operator = Object.keys(operatorObj)[0]
        return Boolean(operator) && (operatorObj as Record<string, unknown>)[operator] !== undefined
      }),
    )
  }, [query?.where])

  return (
    <ListQueryContext
      value={{
        baseFilter,
        collectionSlug,
        data,
        defaultLimit: data?.limit,
        handlePageChange,
        handlePerPageChange,
        handleSearchChange,
        handleSortChange,
        handleWhereChange,
        hasActiveFilters,
        isGroupingBy: Boolean(query?.groupBy),
        orderableFieldName,
        query,
        refineListData,
        resolvedGroupBy: queryFromProps?.groupBy,
        resolvedSearch: queryFromProps?.search,
        searchInput,
        setModified,
        setSearchInput,
        ...contextRef.current,
      }}
    >
      <ListQueryModifiedContext value={modified}>{children}</ListQueryModifiedContext>
    </ListQueryContext>
  )
}
