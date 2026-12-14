'use client'

import type { I18nClient } from '@payloadcms/translations'
import type { ClientCollectionConfig, ViewTypes } from 'payload'

import { getTranslation } from '@payloadcms/translations'
import React from 'react'

import { DefaultListViewTabs } from '../../../elements/DefaultListViewTabs/index.js'
import { HierarchyEditButton } from '../../../elements/Hierarchy/EditButton/index.js'
import { ListHeader } from '../../../elements/ListHeader/index.js'
import { useConfig } from '../../../providers/Config/index.js'
import { DocumentListSelection } from '../DocumentListSelection/index.js'
import './index.css'

const baseClass = 'hierarchy-list-header'

export type HierarchyListHeaderProps = {
  collectionConfig: ClientCollectionConfig
  currentItemId?: null | number | string
  /** Title to display - defaults to collection label if not provided */
  currentItemTitle?: string
  Description?: React.ReactNode
  disableBulkDelete?: boolean
  disableBulkEdit?: boolean
  /** Whether the current user can update the current item. Hides the edit action when false. */
  hasUpdatePermission?: boolean
  i18n: I18nClient
  /** Icon to display in the move drawer */
  MoveDrawerIcon?: React.ReactNode
  viewType?: ViewTypes
}

export function HierarchyListHeader({
  collectionConfig,
  currentItemId,
  currentItemTitle,
  Description,
  disableBulkDelete,
  disableBulkEdit,
  hasUpdatePermission = false,
  i18n,
  MoveDrawerIcon,
  viewType,
}: HierarchyListHeaderProps) {
  const { config } = useConfig()
  const { labels } = collectionConfig
  const title = currentItemTitle || getTranslation(labels?.plural, i18n)

  return (
    <ListHeader
      Actions={[
        <DocumentListSelection
          disableBulkDelete={disableBulkDelete}
          disableBulkEdit={disableBulkEdit}
          hierarchySlug={collectionConfig.slug}
          key="document-list-selection"
          MoveDrawerIcon={MoveDrawerIcon}
          viewType={viewType}
        />,
        <DefaultListViewTabs
          collectionConfig={collectionConfig}
          config={config}
          key="default-list-actions"
          viewType={viewType}
        />,
      ]}
      AfterListHeaderContent={Description}
      className={baseClass}
      title={title}
      TitleActions={[
        currentItemId !== null && currentItemId !== undefined && (
          <HierarchyEditButton
            collectionSlug={collectionConfig.slug}
            hasUpdatePermission={hasUpdatePermission}
            id={currentItemId}
            key="edit-hierarchy-document"
            title={title}
          />
        ),
      ].filter(Boolean)}
    />
  )
}
