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
import './index.css'

const baseClass = 'hierarchy-deletion-warning'

type Props = {
  bulk?: boolean
  collections: ClientCollectionConfig[]
  hasDeletePermission: boolean
  hasTrashPermission: boolean
  id?: string
  isOpen: boolean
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
}: { deletePermanently: boolean } & Pick<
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

function HierarchyDeletionWarningContent({
  id,
  bulk,
  collections,
  hasDeletePermission,
  hasTrashPermission,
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
  const [preview, setPreview] = useState<{
    icons: Record<string, React.ReactNode>
    modes: HierarchyDeletionPreviewModes
    requestKey: string
  }>({
    icons: {},
    modes: {
      permanent: { items: [], status: 'ready' },
      trash: { items: [], status: 'ready' },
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
    permanent: buildPreviewRequest({ ...requestParams, deletePermanently: true }),
    trash: buildPreviewRequest({ ...requestParams, deletePermanently: false }),
  } satisfies HierarchyDeletionPreviewRequestsByMode)
  const selectedPreview =
    preview.requestKey === previewRequestKey
      ? preview.modes[permanentlyDelete ? 'permanent' : 'trash']
      : undefined

  useLayoutEffect(() => {
    onReadyChange?.(selectedPreview?.status === 'ready')
  }, [onReadyChange, permanentlyDelete, selectedPreview?.status])

  useEffect(() => {
    let cancelled = false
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
        if (!cancelled) {
          setPreview({
            icons,
            modes,
            requestKey: previewRequestKey,
          })
        }
      } catch {
        if (!cancelled) {
          setPreview({
            icons: {},
            modes: {
              permanent: { items: [], status: 'error' },
              trash: { items: [], status: 'error' },
            },
            requestKey: previewRequestKey,
          })
        }
      }
    })()

    return () => {
      cancelled = true
    }
  }, [previewRequestKey, serverFunction])

  const renderItem = (
    item: HierarchyDeletionPreviewMode['items'][number],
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
        <>
          <div aria-hidden="true" className={`${baseClass}__headings`}>
            <span className={`${baseClass}__document-heading`}>{t('general:document')}</span>
            <span>{t('general:collection')}</span>
            <span>{t('commandPalette:actions')}</span>
          </div>
          <ul className={`${baseClass}__items`}>
            {selectedPreview.items.map((item, index) => renderItem(item, index, true))}
          </ul>
        </>
      ) : (
        <p className={`${baseClass}__status`} role="status">
          {selectedPreview?.status === 'error' ? t('error:unknown') : t('general:loading')}
        </p>
      )}
    </div>
  )
}

export function HierarchyDeletionWarning(props: Props) {
  return props.isOpen && props.collections.length > 0 ? (
    <HierarchyDeletionWarningContent {...props} />
  ) : null
}
