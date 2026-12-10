'use client'

import type { ClientCollectionConfig, Where } from 'payload'

import { getTranslation } from '@payloadcms/translations'
import React, { useEffect, useMemo, useState } from 'react'

import { DocumentIcon } from '../../icons/Document/index.js'
import { FolderIcon } from '../../icons/Folder/index.js'
import { TagIcon } from '../../icons/Tag/index.js'
import { useConfig } from '../../providers/Config/index.js'
import { useServerFunctions } from '../../providers/ServerFunctions/index.js'
import { useTranslation } from '../../providers/Translation/index.js'
import { shouldPermanentlyDelete } from '../../utilities/shouldPermanentlyDelete.js'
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
  search?: string
  selections: Selection
  viewType?: 'trash'
  where?: Where
}

type PreviewMode = {
  items: PreviewItem[]
  status: 'error' | 'ready'
}

type Props = {
  collections: ClientCollectionConfig[]
  hasDeletePermission: boolean
  hasTrashPermission: boolean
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
  hasDeletePermission,
  hasTrashPermission,
  isOpen,
  permanentlyDelete,
  search,
  selections,
  viewType,
  where,
}: Props) {
  const { i18n, t } = useTranslation()
  const {
    config: { collections: allCollections },
  } = useConfig()
  const { serverFunction } = useServerFunctions()
  const [preview, setPreview] = useState<{
    icons: Record<string, React.ReactNode>
    modes: [PreviewMode, PreviewMode]
    request: string
  }>({
    icons: {},
    modes: [
      { items: [], status: 'ready' },
      { items: [], status: 'ready' },
    ],
    request: '',
  })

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
  const previewRequest = JSON.stringify(
    [false, true].map((checkboxChecked) =>
      [false, true]
        .map((actionPermanentlyDeletes): PreviewRequest => ({
          ...previewParams,
          permanentlyDelete: actionPermanentlyDeletes,
          selections: Object.fromEntries(
            collections
              .filter(
                ({ hierarchy, trash }) =>
                  hierarchy &&
                  shouldPermanentlyDelete({
                    deletePermanently: checkboxChecked,
                    hasDeletePermission,
                    hasTrashPermission: Boolean(trash) && hasTrashPermission,
                    isTrashView: viewType === 'trash',
                  }) === actionPermanentlyDeletes,
              )
              .map(({ slug }) => [slug, selections[slug]]),
          ),
        }))
        .filter(({ selections }) => Object.keys(selections).length > 0),
    ),
  )
  const selectedPreview =
    preview.request === previewRequest ? preview.modes[permanentlyDelete ? 1 : 0] : undefined

  useEffect(() => {
    if (!isOpen || collections.length === 0) {
      return
    }

    let cancelled = false
    void (async () => {
      try {
        const [trashRequests, permanentRequests] = JSON.parse(previewRequest) as [
          PreviewRequest[],
          PreviewRequest[],
        ]
        const loadItems = async (modeRequests: PreviewRequest[]): Promise<PreviewItem[]> => {
          const results = await Promise.all(
            modeRequests.map(async (request) => {
              return (await serverFunction({
                name: 'get-hierarchy-deletion-preview',
                args: request,
              })) as { items: PreviewItem[] }
            }),
          )
          return results.flatMap(({ items }) => items)
        }
        const trashItems = loadItems(trashRequests)
        const permanentItems =
          JSON.stringify(trashRequests) === JSON.stringify(permanentRequests)
            ? trashItems
            : loadItems(permanentRequests)
        const [trashResult, permanentResult] = await Promise.allSettled([
          trashItems,
          permanentItems,
        ])
        if (cancelled) {
          return
        }
        const toMode = (result: PromiseSettledResult<PreviewItem[]>): PreviewMode =>
          result.status === 'fulfilled'
            ? { items: result.value, status: 'ready' }
            : { items: [], status: 'error' }
        const modes: [PreviewMode, PreviewMode] = [toMode(trashResult), toMode(permanentResult)]
        const items = modes.flatMap(({ items }) => items)
        let icons: Record<string, React.ReactNode> | undefined
        if (items.length > 0) {
          try {
            const iconResult = (await serverFunction({
              name: 'render-hierarchy-deletion-icons',
              args: { collectionSlugs: getCollectionSlugs(items) },
            })) as { icons: Record<string, React.ReactNode> }
            icons = iconResult.icons
          } catch {
            // Keep the impact list available if a configured icon cannot render.
          }
        }
        if (!cancelled) {
          setPreview({
            icons: icons ?? {},
            modes,
            request: previewRequest,
          })
        }
      } catch {
        if (!cancelled) {
          setPreview({
            icons: {},
            modes: [
              { items: [], status: 'error' },
              { items: [], status: 'error' },
            ],
            request: previewRequest,
          })
        }
      }
    })()

    return () => {
      cancelled = true
    }
  }, [collections.length, isOpen, previewRequest, serverFunction])

  if (collections.length === 0) {
    return null
  }

  const renderItem = (
    item: PreviewItem,
    index: number,
    isSelectedItem = false,
  ): React.ReactNode => {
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
            <React.Suspense fallback={null}>
              {preview.icons[item.collectionSlug] ?? fallbackIcon}
            </React.Suspense>
          </span>
          <span className={`${baseClass}__title`}>{item.title || collectionLabel}</span>
          <span className={`${baseClass}__collection`}>{collectionLabel}</span>
          <span className={`${baseClass}__action`}>{actionLabel}</span>
        </div>
        {(item.children.length > 0 ||
          (isSelectedItem &&
            collection?.hierarchy &&
            collection.hierarchy.allowHasMany === false)) && (
          <ul className={`${baseClass}__items`}>
            {item.children.length > 0 ? (
              item.children.map((child, childIndex) => renderItem(child, childIndex))
            ) : (
              <li className={`${baseClass}__empty`}>{t('general:noDocuments')}</li>
            )}
          </ul>
        )}
      </li>
    )
  }

  return (
    <div className={baseClass} id={id}>
      {selectedPreview?.status === 'ready' ? (
        <ul className={`${baseClass}__items`}>
          {selectedPreview.items.map((item, index) => renderItem(item, index, true))}
        </ul>
      ) : (
        <p className={`${baseClass}__status`} role="status">
          {selectedPreview?.status === 'error' ? t('error:unknown') : t('general:loading')}
        </p>
      )}
    </div>
  )
}
