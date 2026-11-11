'use client'

import { formatAdminURL, HIERARCHY_CONTENTS_FIELD } from 'payload/shared'
import * as qs from 'qs-esm'
import { useCallback, useEffect, useRef, useState } from 'react'

import type { SearchResult } from './types.js'

import { useBranchParam } from '../../../providers/Branch/index.js'
import { useConfig } from '../../../providers/Config/index.js'
import { useLocale } from '../../../providers/Locale/index.js'

type UseHierarchySearchArgs = {
  collectionSlug: string
  limit?: number
  parentFieldName?: string
  titleField: string
  titlePathField?: string
}

type UseHierarchySearchReturn = {
  clearResults: () => void
  hasNextPage: boolean
  isLoading: boolean
  loadMore: () => Promise<void>
  results: SearchResult[]
  search: (query: string) => Promise<void>
  totalDocs: number
}

export const useHierarchySearch = ({
  collectionSlug,
  limit = 15,
  parentFieldName = 'parent',
  titleField,
  titlePathField = '_h_titlePath',
}: UseHierarchySearchArgs): UseHierarchySearchReturn => {
  const [results, setResults] = useState<SearchResult[]>([])
  const [isLoading, setIsLoading] = useState(false)
  const [hasNextPage, setHasNextPage] = useState(false)
  const [totalDocs, setTotalDocs] = useState(0)
  const [page, setPage] = useState(1)
  const [currentQuery, setCurrentQuery] = useState('')

  const {
    config: {
      routes: { api },
      serverURL,
    },
  } = useConfig()
  const currentLocale = useLocale()
  const locale = currentLocale?.code
  const branch = useBranchParam()

  const requestGeneration = useRef(0)

  useEffect(() => {
    requestGeneration.current += 1
    setResults([])
    setHasNextPage(false)
    setTotalDocs(0)
    setPage(1)
    setCurrentQuery('')
    setIsLoading(false)

    return () => {
      requestGeneration.current += 1
    }
  }, [branch, collectionSlug, locale])

  const fetchResults = useCallback(
    async ({
      append,
      pageToFetch,
      query,
    }: {
      append: boolean
      pageToFetch: number
      query: string
    }) => {
      const generation = ++requestGeneration.current

      setIsLoading(true)

      try {
        const queryString = qs.stringify(
          {
            branch,
            computeHierarchyPaths: true,
            joins: { [HIERARCHY_CONTENTS_FIELD]: false },
            limit,
            locale,
            page: pageToFetch,
            select: {
              [parentFieldName]: true,
              [titleField]: true,
              [titlePathField]: true,
            },
            where: {
              [titleField]: { contains: query },
            },
          },
          { addQueryPrefix: true },
        )

        const url = formatAdminURL({
          apiRoute: api,
          path: `/${collectionSlug}${queryString}`,
          serverURL,
        })

        const response = await fetch(url, { credentials: 'include' })

        if (!response.ok) {
          throw new Error('Search failed')
        }

        const data = await response.json()

        if (generation !== requestGeneration.current) {
          return
        }
        const docs: SearchResult[] = (data.docs || []).map((doc: Record<string, unknown>) => ({
          ...doc,
          path: doc[titlePathField] || '',
        }))

        setResults(append ? (prev) => [...prev, ...docs] : docs)
        setHasNextPage(data.hasNextPage || false)
        setTotalDocs(data.totalDocs || 0)
        setPage(pageToFetch)
        setCurrentQuery(query)
      } catch {
        if (generation === requestGeneration.current && !append) {
          setResults([])
          setHasNextPage(false)
          setTotalDocs(0)
        }
      } finally {
        if (generation === requestGeneration.current) {
          setIsLoading(false)
        }
      }
    },
    [
      api,
      branch,
      collectionSlug,
      limit,
      locale,
      parentFieldName,
      serverURL,
      titleField,
      titlePathField,
    ],
  )

  const search = useCallback(
    async (query: string) => {
      await fetchResults({ append: false, pageToFetch: 1, query })
    },
    [fetchResults],
  )

  const loadMore = useCallback(async () => {
    if (isLoading || !hasNextPage || !currentQuery) {
      return
    }

    await fetchResults({ append: true, pageToFetch: page + 1, query: currentQuery })
  }, [isLoading, hasNextPage, currentQuery, page, fetchResults])

  const clearResults = useCallback(() => {
    requestGeneration.current += 1
    setIsLoading(false)
    setResults([])
    setHasNextPage(false)
    setTotalDocs(0)
    setPage(1)
    setCurrentQuery('')
  }, [])

  return {
    clearResults,
    hasNextPage,
    isLoading,
    loadMore,
    results,
    search,
    totalDocs,
  }
}
