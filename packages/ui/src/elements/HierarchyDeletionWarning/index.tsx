'use client'

import type { ClientCollectionConfig } from 'payload'
import type { HierarchyDeletionPreviewMode } from 'payload/internal'

import { getTranslation } from '@payloadcms/translations'
import React, { useState } from 'react'

import { WarningIcon } from '../../icons/Warning/index.js'
import { useConfig } from '../../providers/Config/index.js'
import { useTranslation } from '../../providers/Translation/index.js'
import { getDocumentListItemURL } from '../../views/List/getDocumentListItemURL.js'
import { CollectionIcon } from '../CollectionIcon/index.js'
import { Link } from '../Link/index.js'
import { ShimmerEffect } from '../ShimmerEffect/index.js'
import { TreeRow } from '../Tree/TreeRow/index.js'
import './index.css'

const baseClass = 'hierarchy-deletion-warning'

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

export function HierarchyDeletionWarning({
  id,
  collections,
  isPermanentDeletion,
  openedOn,
  preview: selectedPreview,
  singleCollection,
}: {
  collections: ClientCollectionConfig[]
  id?: string
  isPermanentDeletion: boolean
  openedOn?: number
  preview?: HierarchyDeletionPreviewMode
  singleCollection?: ClientCollectionConfig
}) {
  const { i18n, t } = useTranslation()
  const {
    config: {
      collections: allCollections,
      routes: { admin: adminRoute },
    },
  } = useConfig()
  const [toggledBranches, setToggledBranches] = useState<{
    ids: Set<string>
    openedOn?: number
  }>(() => ({ ids: new Set() }))
  const showDeletionNotice = canAffectUntrashableDocuments({ allCollections, collections })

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
      const isToggled = toggledBranches.openedOn === openedOn && toggledBranches.ids.has(docKey)
      const isExpanded = depth === 0 ? !isToggled : isToggled
      const toggleLabel = `${t(isExpanded ? 'general:collapse' : 'general:expand')}: ${item.title || collectionLabel}`

      return (
        <li className={`${baseClass}__item`} key={docKey}>
          <TreeRow
            className={`${baseClass}__row`}
            depth={depth}
            hasChildren={isExpandable}
            isExpanded={isExpanded}
            layout="floating"
            onToggle={() =>
              setToggledBranches((current) => {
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
              <CollectionIcon collectionSlug={item.collectionSlug} placement="table-cell" />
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
