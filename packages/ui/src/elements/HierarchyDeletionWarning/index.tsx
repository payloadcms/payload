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
import { WarningIcon } from '../../icons/Warning/index.js'
import { useConfig } from '../../providers/Config/index.js'
import { useServerFunctions } from '../../providers/ServerFunctions/index.js'
import { useTranslation } from '../../providers/Translation/index.js'
import { shouldPermanentlyDelete } from '../../utilities/shouldPermanentlyDelete.js'
import { getDocumentListItemURL } from '../../views/List/getDocumentListItemURL.js'
import { Link } from '../Link/index.js'
import { useModal } from '../Modal/index.js'
import { ShimmerEffect } from '../ShimmerEffect/index.js'
import { TreeRow } from '../Tree/TreeRow/index.js'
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
  onTitleChange?: (title: null | string) => void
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
  onTitleChange,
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
      routes: { admin: adminRoute },
    },
  } = useConfig()
  const { serverFunction } = useServerFunctions()
  const { modalState } = useModal()
  const openedOn = modalState[modalSlug]?.openedOn
  const [collapsedBranches, setCollapsedBranches] = useState<{
    ids: Set<string>
    openedOn?: number
  }>(() => ({ ids: new Set() }))
  const [preview, setPreview] = useState<{
    icons: Record<string, React.ReactNode>
    modes: HierarchyDeletionPreviewModes
    openedOn?: number
    requestKey: string
  }>({
    icons: {},
    modes: {
      permanent: {
        hasMoreRoots: false,
        hitTotalLimit: false,
        items: [],
        status: 'ready',
      },
      trash: {
        hasMoreRoots: false,
        hitTotalLimit: false,
        items: [],
        status: 'ready',
      },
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
  const isPermanentDeletion = buildPreviewRequest({
    ...requestParams,
    deletePermanently: permanentlyDelete,
  }).permanentlyDelete
  const showDeletionNotice = canAffectUntrashableDocuments({ allCollections, collections })

  useLayoutEffect(() => {
    onReadyChange?.(selectedPreview?.status === 'ready')
  }, [onReadyChange, permanentlyDelete, selectedPreview?.status])

  const selectedIDs = Object.values(selections).flatMap(({ ids = [] }) => ids)
  const isSingleSelection =
    selectedIDs.length === 1 && !Object.values(selections).some(({ all }) => all)
  const singleItem = isSingleSelection ? selectedPreview?.items[0] : undefined
  const singleCollection = isSingleSelection ? collections[0] : undefined

  useLayoutEffect(() => {
    onTitleChange?.(isSingleSelection ? (singleItem?.title ?? null) : null)
  }, [isSingleSelection, onTitleChange, singleItem?.title])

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
          setPreview({
            icons,
            modes,
            openedOn,
            requestKey: previewRequestKey,
          })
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
            permanent: {
              hasMoreRoots: false,
              hitTotalLimit: false,
              items: [],
              status: 'error',
            },
            trash: {
              hasMoreRoots: false,
              hitTotalLimit: false,
              items: [],
              status: 'error',
            },
          },
        })
      }
    })()

    return () => {
      cancelled = true
      window.clearTimeout(showPreviewTimeout)
    }
  }, [isOpen, openedOn, previewRequestKey, serverFunction])

  const renderItems = ({
    depth = 0,
    items,
  }: {
    depth?: number
    items: HierarchyDeletionPreviewMode['items']
  }): React.ReactNode =>
    items.map((item) => {
      const collection = allCollections.find(({ slug }) => slug === item.collectionSlug)
      const collectionLabel = collection
        ? getTranslation(collection.labels.singular, i18n)
        : item.collectionSlug
      const actionLabel =
        item.action === 'delete' ? t('general:permanentlyDelete') : t('general:trash')
      const docKey = `${item.collectionSlug}-${item.id}`
      const isExpandable = Boolean(
        item.children.length > 0 ||
        item.hasMoreChildren ||
        (collection?.hierarchy && !collection.hierarchy.allowHasMany),
      )
      const isExpanded =
        collapsedBranches.openedOn !== openedOn || !collapsedBranches.ids.has(docKey)
      const toggleLabel = `${t(isExpanded ? 'general:collapse' : 'general:expand')}: ${item.title || collectionLabel}`

      const fallbackIcon = collection?.hierarchy ? (
        collection.hierarchy.allowHasMany ? (
          <TagIcon size={24} />
        ) : (
          <FolderIcon size={24} />
        )
      ) : (
        <DocumentIcon size={24} />
      )

      return (
        <li className={`${baseClass}__item`} key={docKey}>
          <TreeRow
            className={`${baseClass}__row`}
            depth={depth}
            hasChildren={isExpandable}
            isExpanded={isExpanded}
            layout="floating"
            onToggle={() =>
              setCollapsedBranches((current) => {
                const ids = new Set(current.openedOn === openedOn ? current.ids : [])
                if (ids.has(docKey)) {
                  ids.delete(docKey)
                } else {
                  ids.add(docKey)
                }
                return { ids, openedOn }
              })
            }
            toggleLabel={toggleLabel}
          >
            <span aria-hidden="true" className={`${baseClass}__icon`}>
              <React.Suspense fallback={null}>
                {preview.icons[item.collectionSlug] ?? fallbackIcon}
              </React.Suspense>
            </span>
            {item.title ? (
              <Link
                aria-label={`${item.title} (${collectionLabel}, ${t('fields:openInNewTab')})`}
                className={`${baseClass}__title ${baseClass}__title-link`}
                href={getDocumentListItemURL({
                  adminRoute,
                  collectionSlug: item.collectionSlug,
                  documentID: item.id,
                  hierarchyParentFieldName:
                    !item.isTrashed && collection?.hierarchy
                      ? collection.hierarchy.parentFieldName
                      : undefined,
                  viewType: item.isTrashed ? 'trash' : 'list',
                })}
                rel="noopener noreferrer"
                target="_blank"
              >
                {item.title}
              </Link>
            ) : (
              <span className={`${baseClass}__title`}>{collectionLabel}</span>
            )}
            <span className={`${baseClass}__collection-cell`}>
              <span className="sr-only">{t('general:collection')}: </span>
              {!isPermanentDeletion && item.action === 'delete' && (
                <span aria-hidden="true" className={`${baseClass}__warning-icon`}>
                  <WarningIcon size={16} />
                </span>
              )}
              <span className={`${baseClass}__collection`} title={collectionLabel}>
                {collectionLabel}
              </span>
            </span>
            <span className={`${baseClass}__action-cell sr-only`}>
              <span className="sr-only">{t('commandPalette:actions')}: </span>
              <span className={`${baseClass}__action`}>{actionLabel}</span>
            </span>
          </TreeRow>
          {isExpandable && isExpanded && (
            <ul className={`${baseClass}__items`}>
              {renderItems({
                depth: depth + 1,
                items: item.children,
              })}
              {(item.hasMoreChildren || item.children.length === 0) && (
                <li className={`${baseClass}__continuation`}>
                  <TreeRow className={`${baseClass}__empty`} depth={depth + 1} layout="floating">
                    <span className={`${baseClass}__empty-label`}>
                      {item.hasMoreChildren
                        ? t('hierarchy:moreDocumentsNotShown')
                        : t('general:noDocuments')}
                    </span>
                  </TreeRow>
                </li>
              )}
            </ul>
          )}
        </li>
      )
    })

  /* eslint-disable jsx-a11y/no-noninteractive-tabindex -- Keyboard users need to focus the scrollable preview. */
  return (
    <div className={baseClass}>
      <p className={`${baseClass}__description`}>
        {singleCollection
          ? t(
              isPermanentDeletion ? 'hierarchy:deleteItemContents' : 'hierarchy:trashItemContents',
              {
                label: getTranslation(singleCollection.labels.singular, i18n),
              },
            )
          : t(isPermanentDeletion ? 'hierarchy:deleteContents' : 'hierarchy:trashContents')}
      </p>
      <div className={`${baseClass}__table`}>
        <div
          aria-busy={!selectedPreview}
          aria-label={t('general:documents')}
          className={`${baseClass}__scroll`}
          id={id}
          role="region"
          tabIndex={0}
        >
          <ul className={`${baseClass}__items`}>
            {selectedPreview?.status === 'ready' ? (
              <>
                {renderItems({ items: selectedPreview.items })}
                {(selectedPreview.hasMoreRoots || selectedPreview.hitTotalLimit) && (
                  <li className={`${baseClass}__empty`}>{t('hierarchy:moreDocumentsNotShown')}</li>
                )}
              </>
            ) : selectedPreview?.status === 'error' ? (
              <li className={`${baseClass}__status`} role="status">
                <span>{t('error:unknown')}</span>
              </li>
            ) : (
              <li className={`${baseClass}__loading`}>
                <span className="sr-only" role="status">
                  {t('general:loading')}
                </span>
                <div aria-hidden="true">
                  {Array.from({ length: 7 }, (_, index) => (
                    <div className={`${baseClass}__skeleton-row`} key={index}>
                      <ShimmerEffect
                        className={`${baseClass}__skeleton-icon`}
                        disableInlineStyles
                      />
                      <ShimmerEffect
                        className={`${baseClass}__skeleton-title`}
                        disableInlineStyles
                      />
                      <ShimmerEffect
                        className={`${baseClass}__skeleton-collection`}
                        disableInlineStyles
                      />
                    </div>
                  ))}
                </div>
              </li>
            )}
          </ul>
        </div>
      </div>
      {showDeletionNotice && (
        <p className={`${baseClass}__notice`} role="status">
          <span aria-hidden="true" className={`${baseClass}__warning-icon`}>
            <WarningIcon size={16} />
          </span>
          <span>{t('hierarchy:untrashableDocuments')}</span>
        </p>
      )}
    </div>
  )
  /* eslint-enable jsx-a11y/no-noninteractive-tabindex */
}

export function HierarchyDeletionWarning(props: Props) {
  return props.collections.length > 0 ? <HierarchyDeletionWarningContent {...props} /> : null
}
