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
import './index.css'

const baseClass = 'hierarchy-deletion-warning'

type PreviewItem = {
  action: 'alreadyTrashed' | 'delete' | 'removeReference' | 'trash'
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

type Props = {
  collections: ClientCollectionConfig[]
  id?: string
  isOpen: boolean
  permanentlyDelete: boolean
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
  }>({ icons: {}, items: [], request: '', status: 'idle' })

  const previewRequest = useMemo(
    () =>
      JSON.stringify({
        permanentlyDelete,
        search,
        selections: Object.fromEntries(
          collections
            .filter(({ hierarchy }) => hierarchy)
            .map(({ slug }) => [slug, selections[slug]]),
        ),
        viewType,
        where,
      }),
    [collections, permanentlyDelete, search, selections, viewType, where],
  )

  useEffect(() => {
    if (!isOpen || collections.length === 0) {
      return
    }

    const controller = new AbortController()
    void (async () => {
      try {
        const url = formatAdminURL({ apiRoute: api, path: '/hierarchy/deletion-preview' })
        const response = await requests.post(url, {
          body: previewRequest,
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
        })
        if (!response.ok) {
          throw new Error('Could not load hierarchy deletion preview')
        }
        const result = (await response.json()) as { items: PreviewItem[] }
        if (!controller.signal.aborted) {
          setPreview({ icons: {}, items: result.items, request: previewRequest, status: 'ready' })
        }
        try {
          const iconResult = (await serverFunction({
            name: 'render-hierarchy-deletion-icons',
            args: { collectionSlugs: getCollectionSlugs(result.items) },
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
          setPreview({ icons: {}, items: [], request: previewRequest, status: 'error' })
        }
      }
    })()

    return () => controller.abort()
  }, [api, collections.length, isOpen, previewRequest, serverFunction])

  if (collections.length === 0) {
    return null
  }

  const previewStatus = preview.request === previewRequest ? preview.status : 'loading'

  const renderItem = (item: PreviewItem, index: number): React.ReactNode => {
    const collection = allCollections.find(({ slug }) => slug === item.collectionSlug)
    const collectionLabel = collection
      ? getTranslation(collection.labels.singular, i18n)
      : item.collectionSlug
    const actionLabel =
      item.action === 'delete'
        ? t('general:delete')
        : item.action === 'removeReference'
          ? t('general:remove')
          : t('general:trash')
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
      {previewStatus === 'ready' ? (
        <ul className={`${baseClass}__items`}>{preview.items.map(renderItem)}</ul>
      ) : (
        <p className={`${baseClass}__status`} role="status">
          {previewStatus === 'error' ? t('error:unknown') : t('general:loading')}
        </p>
      )}
    </div>
  )
}
