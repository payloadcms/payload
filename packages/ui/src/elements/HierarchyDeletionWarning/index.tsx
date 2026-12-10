'use client'

import type { ClientCollectionConfig, Where } from 'payload'
import type {
  HierarchyDeletionPreviewMode,
  HierarchyDeletionPreviewModes,
  HierarchyDeletionPreviewRequest,
  HierarchyDeletionPreviewRequestsByMode,
  HierarchyDeletionPreviewSelection,
} from 'payload/internal'

import { getTranslation } from '@payloadcms/translations'
import React, { useEffect, useLayoutEffect, useState } from 'react'

import { DocumentIcon } from '../../icons/Document/index.js'
import { FolderIcon } from '../../icons/Folder/index.js'
import { TagIcon } from '../../icons/Tag/index.js'
import { useConfig } from '../../providers/Config/index.js'
import { useServerFunctions } from '../../providers/ServerFunctions/index.js'
import { useTranslation } from '../../providers/Translation/index.js'
import { shouldPermanentlyDelete } from '../../utilities/shouldPermanentlyDelete.js'
import { useModal } from '../Modal/index.js'
import { Spinner } from '../Spinner/index.js'
import './index.css'

const baseClass = 'hierarchy-deletion-warning'
const minimumLoadingTime = 350

type Props = {
  bulk?: boolean
  collections: ClientCollectionConfig[]
  hasDeletePermission: boolean
  hasTrashPermission: boolean
  id?: string
  isOpen: boolean
  modalSlug: string
  onReadyChange?: (ready: boolean) => void
  permanentlyDelete: boolean
  search?: string
  selections: HierarchyDeletionPreviewSelection
  viewType?: 'trash'
  where?: Where
}

function buildPreviewRequest({
  bulk,
  collections,
  deletePermanently,
  hasDeletePermission,
  hasTrashPermission,
  search,
  selections,
  viewType,
  where,
}: {
  deletePermanently: boolean
} & Pick<
  Props,
  | 'bulk'
  | 'collections'
  | 'hasDeletePermission'
  | 'hasTrashPermission'
  | 'search'
  | 'selections'
  | 'viewType'
  | 'where'
>): HierarchyDeletionPreviewRequest {
  return {
    bulk,
    permanentlyDelete: shouldPermanentlyDelete({
      deletePermanently,
      hasDeletePermission,
      hasTrashPermission: collections.every(({ trash }) => Boolean(trash)) && hasTrashPermission,
      isTrashView: viewType === 'trash',
    }),
    search,
    selections: Object.fromEntries(collections.map(({ slug }) => [slug, selections[slug]])),
    viewType,
    where,
  }
}

function hasUntrashableDocument({
  collections,
  items,
}: {
  collections: ClientCollectionConfig[]
  items: HierarchyDeletionPreviewMode['items']
}): boolean {
  return items.some((item) => {
    const collection = collections.find(({ slug }) => slug === item.collectionSlug)

    return (
      (item.action === 'delete' && Boolean(collection && !collection.trash)) ||
      hasUntrashableDocument({ collections, items: item.children })
    )
  })
}

function hasMoreDocuments(items: HierarchyDeletionPreviewMode['items']): boolean {
  return items.some((item) => item.hasMoreChildren || hasMoreDocuments(item.children))
}

function countPreviewItems(items: HierarchyDeletionPreviewMode['items']): number {
  return items.reduce((count, item) => count + 1 + countPreviewItems(item.children), 0)
}

function canAffectUntrashableDocuments({
  allCollections,
  collections,
}: {
  allCollections: ClientCollectionConfig[]
  collections: ClientCollectionConfig[]
}): boolean {
  const visited = new Set<string>()
  const visit = (collection: ClientCollectionConfig): boolean => {
    if (visited.has(collection.slug)) {
      return false
    }
    visited.add(collection.slug)
    if (!collection.trash) {
      return true
    }
    if (!collection.hierarchy) {
      return false
    }
    return Object.entries(collection.hierarchy.relatedCollections).some(([slug, { hasMany }]) => {
      const related = allCollections.find((candidate) => candidate.slug === slug)
      return !hasMany && Boolean(related && visit(related))
    })
  }
  return collections.some(visit)
}

function HierarchyDeletionWarningContent({
  id,
  bulk,
  collections,
  hasDeletePermission,
  hasTrashPermission,
  isOpen,
  modalSlug,
  onReadyChange,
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
  const { modalState } = useModal()
  const openedOn = modalState[modalSlug]?.openedOn
  const [preview, setPreview] = useState<{
    icons: Record<string, React.ReactNode>
    modes: HierarchyDeletionPreviewModes
    openedOn?: number
    requestKey: string
  }>({
    icons: {},
    modes: {
      permanent: { hasMoreRoots: false, hitTotalLimit: false, items: [], status: 'ready' },
      trash: { hasMoreRoots: false, hitTotalLimit: false, items: [], status: 'ready' },
    },
    requestKey: '',
  })

  const requestParams = {
    bulk,
    collections,
    hasDeletePermission,
    hasTrashPermission,
    search,
    selections,
    viewType,
    where,
  }
  const previewRequestKey = JSON.stringify({
    permanent: buildPreviewRequest({
      ...requestParams,
      deletePermanently: true,
    }),
    trash: buildPreviewRequest({
      ...requestParams,
      deletePermanently: false,
    }),
  } satisfies HierarchyDeletionPreviewRequestsByMode)
  const selectedPreview =
    preview.requestKey === previewRequestKey && (!isOpen || preview.openedOn === openedOn)
      ? preview.modes[permanentlyDelete ? 'permanent' : 'trash']
      : undefined
  const showUntrashableNotice =
    !permanentlyDelete &&
    selectedPreview?.status === 'ready' &&
    ((canAffectUntrashableDocuments({ allCollections, collections }) &&
      (selectedPreview.hasMoreRoots ||
        selectedPreview.hitTotalLimit ||
        hasMoreDocuments(selectedPreview.items))) ||
      hasUntrashableDocument({ collections: allCollections, items: selectedPreview.items }))

  useLayoutEffect(() => {
    onReadyChange?.(selectedPreview?.status === 'ready')
  }, [onReadyChange, permanentlyDelete, selectedPreview?.status])

  useEffect(() => {
    if (!isOpen) {
      return
    }

    let cancelled = false
    let showPreviewTimeout: number | undefined
    const requestStartedAt = Date.now()
    const showPreview = ({
      icons,
      modes,
    }: {
      icons: Record<string, React.ReactNode>
      modes: HierarchyDeletionPreviewModes
    }) => {
      if (cancelled) {
        return
      }
      const updatePreview = () => {
        if (!cancelled) {
          setPreview({ icons, modes, openedOn, requestKey: previewRequestKey })
        }
      }
      const remainingTime = minimumLoadingTime - (Date.now() - requestStartedAt)

      if (remainingTime > 0) {
        showPreviewTimeout = window.setTimeout(updatePreview, remainingTime)
      } else {
        updatePreview()
      }
    }

    void (async () => {
      try {
        const { icons, modes } = (await serverFunction({
          name: 'get-hierarchy-deletion-preview',
          args: {
            requestsByMode: JSON.parse(previewRequestKey) as HierarchyDeletionPreviewRequestsByMode,
          },
        })) as {
          icons: Record<string, React.ReactNode>
          modes: HierarchyDeletionPreviewModes
        }
        showPreview({ icons, modes })
      } catch {
        showPreview({
          icons: {},
          modes: {
            permanent: { hasMoreRoots: false, hitTotalLimit: false, items: [], status: 'error' },
            trash: { hasMoreRoots: false, hitTotalLimit: false, items: [], status: 'error' },
          },
        })
      }
    })()

    return () => {
      cancelled = true
      window.clearTimeout(showPreviewTimeout)
    }
  }, [isOpen, openedOn, previewRequestKey, serverFunction])

  const renderItem = (
    item: HierarchyDeletionPreviewMode['items'][number],
    isSelectedItem = false,
  ): React.ReactNode => {
    const collection = allCollections.find(({ slug }) => slug === item.collectionSlug)
    const collectionLabel = collection
      ? getTranslation(collection.labels.singular, i18n)
      : item.collectionSlug
    const actionLabel =
      item.action === 'delete' ? t('general:permanentlyDelete') : t('general:trash')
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
      <li className={`${baseClass}__item`} key={`${item.collectionSlug}-${item.id}`}>
        <div className={`${baseClass}__row`}>
          <span aria-hidden="true" className={`${baseClass}__icon`}>
            <React.Suspense fallback={null}>
              {preview.icons[item.collectionSlug] ?? fallbackIcon}
            </React.Suspense>
          </span>
          <span className={`${baseClass}__title`}>{item.title || collectionLabel}</span>
          <span className={`${baseClass}__collection-cell`}>
            <span className={`${baseClass}__field-label`}>{t('general:collection')}: </span>
            <span className={`${baseClass}__collection`}>{collectionLabel}</span>
          </span>
          <span className={`${baseClass}__action-cell`}>
            <span className={`${baseClass}__field-label`}>{t('commandPalette:actions')}: </span>
            <span className={`${baseClass}__action`}>{actionLabel}</span>
          </span>
        </div>
        {(item.children.length > 0 ||
          item.hasMoreChildren ||
          (isSelectedItem &&
            collection?.hierarchy &&
            collection.hierarchy.allowHasMany === false)) && (
          <ul className={`${baseClass}__items`}>
            {item.children.length > 0 ? (
              item.children.map((child) => renderItem(child))
            ) : !item.hasMoreChildren ? (
              <li className={`${baseClass}__empty`}>{t('general:noDocuments')}</li>
            ) : null}
            {item.hasMoreChildren && (
              <li className={`${baseClass}__empty`}>
                {t('hierarchy:moreDocumentsNotShown', { count: item.children.length })}
              </li>
            )}
          </ul>
        )}
      </li>
    )
  }

  /* eslint-disable jsx-a11y/no-noninteractive-tabindex -- Keyboard users need to focus the horizontally scrollable preview. */
  return (
    <>
      <div
        aria-label={t('general:documents')}
        className={baseClass}
        id={id}
        role="region"
        tabIndex={0}
      >
        <div aria-hidden="true" className={`${baseClass}__headings`}>
          <span className={`${baseClass}__document-heading`}>{t('general:document')}</span>
          <span>{t('general:collection')}</span>
          <span>{t('commandPalette:actions')}</span>
        </div>
        <ul className={`${baseClass}__items`}>
          {selectedPreview?.status === 'ready' ? (
            <>
              {selectedPreview.items.map((item) => renderItem(item, true))}
              {(selectedPreview.hasMoreRoots || selectedPreview.hitTotalLimit) && (
                <li className={`${baseClass}__empty`}>
                  {t('hierarchy:moreDocumentsNotShown', {
                    count: countPreviewItems(selectedPreview.items),
                  })}
                </li>
              )}
            </>
          ) : (
            <li className={`${baseClass}__status`} role="status">
              {selectedPreview?.status === 'error' ? t('error:unknown') : <Spinner />}
            </li>
          )}
        </ul>
      </div>
      {showUntrashableNotice && (
        <p className={`${baseClass}__notice`} role="status">
          {t('hierarchy:untrashableDocuments')}
        </p>
      )}
    </>
  )
  /* eslint-enable jsx-a11y/no-noninteractive-tabindex */
}

export function HierarchyDeletionWarning(props: Props) {
  return props.collections.length > 0 ? <HierarchyDeletionWarningContent {...props} /> : null
}
