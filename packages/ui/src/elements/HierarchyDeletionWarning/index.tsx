'use client'

import type { ClientCollectionConfig, Where } from 'payload'

import { getTranslation } from '@payloadcms/translations'
import { formatAdminURL } from 'payload/shared'
import React, { useEffect, useMemo, useState } from 'react'

import { DocumentIcon } from '../../icons/Document/index.js'
import { FolderIcon } from '../../icons/Folder/index.js'
import { TagIcon } from '../../icons/Tag/index.js'
import { useConfig } from '../../providers/Config/index.js'
import { useServerFunctions } from '../../providers/ServerFunctions/index.js'
import { useTranslation } from '../../providers/Translation/index.js'
import { requests } from '../../utilities/api.js'
import { Spinner } from '../Spinner/index.js'
import './index.css'

const baseClass = 'hierarchy-deletion-warning'

type PreviewItem = {
  action: 'alreadyTrashed' | 'delete' | 'trash'
  children: PreviewItem[]
  collectionSlug: string
  title: null | string
}

function getCollectionSlugs(items: PreviewItem[]): string[] {
  const slugs = new Set<string>()

  const visit = (item: PreviewItem) => {
    slugs.add(item.collectionSlug)
    item.children.forEach(visit)
  }

  items.forEach(visit)
  return [...slugs]
}

type Selection = Record<string, { all?: boolean; ids?: (number | string)[] }>

type PreviewRequest = {
  permanentlyDelete: boolean
  permanentlyDeleteAssignedDocuments?: boolean
  search?: string
  selections: Selection
  viewType?: 'trash'
  where?: Where
}

type Props = {
  collections: ClientCollectionConfig[]
  id?: string
  isOpen: boolean
  permanentlyDelete: boolean
  permanentlyDeleteAssignedDocuments?: boolean
  permanentlyDeleteCollections?: string[]
  search?: string
  selections: Selection
  viewType?: 'trash'
  where?: Where
}

export function HierarchyDeletionWarning({
  id,
  collections,
  isOpen,
  permanentlyDelete,
  permanentlyDeleteAssignedDocuments,
  permanentlyDeleteCollections,
  search,
  selections,
  viewType,
  where,
}: Props) {
  const { i18n, t } = useTranslation()
  const {
    config: {
      collections: allCollections,
      routes: { api },
    },
  } = useConfig()
  const { serverFunction } = useServerFunctions()
  const [preview, setPreview] = useState<{
    icons: Record<string, React.ReactNode>
    items: PreviewItem[]
    request: string
    status: 'error' | 'idle' | 'loading' | 'ready'
    target: string
  }>({ icons: {}, items: [], request: '', status: 'idle', target: '' })

  const previewParams = useMemo(
    () => ({
      search,
      selections: Object.fromEntries(
        collections
          .filter(({ hierarchy }) => hierarchy)
          .map(({ slug }) => [slug, selections[slug]]),
      ),
      viewType,
      where,
    }),
    [collections, search, selections, viewType, where],
  )
  const previewTarget = JSON.stringify(previewParams)
  const previewRequest = JSON.stringify(
    [false, true]
      .map((deletePermanently): PreviewRequest => ({
        ...previewParams,
        permanentlyDelete: deletePermanently,
        permanentlyDeleteAssignedDocuments: deletePermanently && permanentlyDeleteAssignedDocuments,
        selections: Object.fromEntries(
          collections
            .filter(({ slug, hierarchy }) => {
              if (!hierarchy) {
                return false
              }
              return permanentlyDeleteCollections
                ? permanentlyDeleteCollections.includes(slug) === deletePermanently
                : permanentlyDelete === deletePermanently
            })
            .map(({ slug }) => [slug, selections[slug]]),
        ),
      }))
      .filter(({ selections }) => Object.keys(selections).length > 0),
  )

  useEffect(() => {
    if (!isOpen || collections.length === 0) {
      return
    }

    const controller = new AbortController()
    void (async () => {
      try {
        const url = formatAdminURL({ apiRoute: api, path: '/hierarchy/deletion-preview' })
        const previewRequests = JSON.parse(previewRequest) as PreviewRequest[]
        const results = await Promise.all(
          previewRequests.map(async (request) => {
            const response = await requests.post(url, {
              body: JSON.stringify(request),
              headers: { 'Content-Type': 'application/json' },
              signal: controller.signal,
            })
            if (!response.ok) {
              throw new Error('Could not load hierarchy deletion preview')
            }
            return (await response.json()) as { items: PreviewItem[] }
          }),
        )
        const items = results.flatMap(({ items }) => items)
        if (!controller.signal.aborted) {
          setPreview((current) => ({
            icons: current.target === previewTarget ? current.icons : {},
            items,
            request: previewRequest,
            status: 'ready',
            target: previewTarget,
          }))
        }
        try {
          const iconResult = (await serverFunction({
            name: 'render-hierarchy-deletion-icons',
            args: { collectionSlugs: getCollectionSlugs(items) },
          })) as { icons: Record<string, React.ReactNode> }
          if (!controller.signal.aborted) {
            setPreview((current) =>
              current.request === previewRequest
                ? { ...current, icons: iconResult.icons }
                : current,
            )
          }
        } catch {
          // Keep the impact list available if a configured icon cannot render.
        }
      } catch {
        if (!controller.signal.aborted) {
          setPreview({
            icons: {},
            items: [],
            request: previewRequest,
            status: 'error',
            target: previewTarget,
          })
        }
      }
    })()

    return () => controller.abort()
  }, [api, collections.length, isOpen, previewRequest, previewTarget, serverFunction])

  if (collections.length === 0) {
    return null
  }

  const previewStatus = preview.request === previewRequest ? preview.status : 'loading'
  const showItems = preview.target === previewTarget && preview.status === 'ready'

  const renderItem = (item: PreviewItem, index: number): React.ReactNode => {
    const collection = allCollections.find(({ slug }) => slug === item.collectionSlug)
    const collectionLabel = collection
      ? getTranslation(collection.labels.singular, i18n)
      : item.collectionSlug
    const actionLabel = item.action === 'delete' ? t('general:delete') : t('general:trash')
    const fallbackIcon = collection?.hierarchy ? (
      collection.hierarchy.allowHasMany ? (
        <TagIcon size={16} />
      ) : (
        <FolderIcon size={16} />
      )
    ) : (
      <DocumentIcon size={16} />
    )

    return (
      <li className={`${baseClass}__item`} key={`${item.collectionSlug}-${item.title}-${index}`}>
        <div className={`${baseClass}__row`}>
          <span aria-hidden="true" className={`${baseClass}__icon`}>
            <React.Suspense fallback={fallbackIcon}>
              {preview.icons[item.collectionSlug] ?? fallbackIcon}
            </React.Suspense>
          </span>
          <span className={`${baseClass}__title`}>{item.title || collectionLabel}</span>
          <span className={`${baseClass}__collection`}>{collectionLabel}</span>
          <span className={`${baseClass}__action`}>{actionLabel}</span>
        </div>
        {item.children.length > 0 && (
          <ul className={`${baseClass}__items`}>{item.children.map(renderItem)}</ul>
        )}
      </li>
    )
  }

  return (
    <div className={baseClass} id={id}>
      {showItems ? (
        <ul aria-busy={previewStatus === 'loading'} className={`${baseClass}__items`}>
          {preview.items.map(renderItem)}
        </ul>
      ) : null}
      {previewStatus === 'loading' && showItems ? (
        <div className={`${baseClass}__overlay`} role="status">
          <Spinner size="sm" />
        </div>
      ) : !showItems ? (
        <p className={`${baseClass}__status`} role="status">
          {previewStatus === 'error' ? t('error:unknown') : t('general:loading')}
        </p>
      ) : null}
    </div>
  )
}
