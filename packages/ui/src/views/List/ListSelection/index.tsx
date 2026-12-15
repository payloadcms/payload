'use client'
import type { ClientCollectionConfig, ViewTypes, Where } from 'payload'

import {
  combineWhereConstraints,
  fieldIsHiddenOrDisabled,
  getFieldPermissions,
} from 'payload/shared'
import * as qs from 'qs-esm'
import React, { Fragment, useCallback, useMemo } from 'react'

import { DeleteMany } from '../../../elements/DeleteMany/index.js'
import { EditMany } from '../../../elements/EditMany/index.js'
import { ListSelection_v4, ListSelectionButton } from '../../../elements/ListSelection/index.js'
import { PublishMany } from '../../../elements/PublishMany/index.js'
import { RestoreMany } from '../../../elements/RestoreMany/index.js'
import { UnpublishMany } from '../../../elements/UnpublishMany/index.js'
import { useAuth } from '../../../providers/Auth/index.js'
import { useListQuery } from '../../../providers/ListQuery/index.js'
import { useNestedDocsTree } from '../../../providers/NestedDocs/index.js'
import { useRouteCache } from '../../../providers/RouteCache/index.js'
import { useRouter, useSearchParams } from '../../../providers/RouterAdapter/index.js'
import { SelectAllStatus, useSelection } from '../../../providers/Selection/index.js'
import { useTranslation } from '../../../providers/Translation/index.js'
import { parseSearchParams } from '../../../utilities/parseSearchParams.js'
import { NestedDocMove } from '../NestedDocMove/index.js'

export type ListSelectionProps = {
  collectionConfig?: ClientCollectionConfig
  disableBulkDelete?: boolean
  disableBulkEdit?: boolean
  hasDeletePermission?: boolean
  hasTrashPermission?: boolean
  label: string
  modalPrefix?: string
  showSelectAllAcrossPages?: boolean
  viewType?: ViewTypes
  where?: Where
}

export const ListSelection: React.FC<ListSelectionProps> = ({
  collectionConfig,
  disableBulkDelete,
  disableBulkEdit,
  hasDeletePermission: hasDeletePermissionFromProps,
  hasTrashPermission: hasTrashPermissionFromProps,
  label,
  modalPrefix,
  showSelectAllAcrossPages = true,
  viewType,
  where,
}) => {
  const { count, selectAll, selectedIDs, toggleAll, totalDocs } = useSelection()
  const { t } = useTranslation()
  const tree = useNestedDocsTree()
  const { permissions } = useAuth()
  const { baseFilter, query } = useListQuery()
  const router = useRouter()
  const searchParams = useSearchParams()
  const { clearRouteCache } = useRouteCache()

  const onActionSuccess = useCallback(() => toggleAll(), [toggleAll])
  const bulkActionWhere = useMemo(() => {
    const combinedWhere = combineWhereConstraints([baseFilter, query?.where, where])

    return Object.keys(combinedWhere).length > 0 ? combinedWhere : undefined
  }, [baseFilter, query?.where, where])

  if (count === 0) {
    return null
  }

  const isTrashView = collectionConfig?.trash && viewType === 'trash'

  const collectionPermissions = permissions?.collections?.[collectionConfig?.slug]
  const hasDeletePermission =
    hasDeletePermissionFromProps !== undefined
      ? hasDeletePermissionFromProps
      : Boolean(collectionPermissions?.delete)
  const hasTrashPermission =
    hasTrashPermissionFromProps !== undefined ? hasTrashPermissionFromProps : hasDeletePermission
  const canShowDeleteButton =
    viewType === 'trash' ? hasDeletePermission : hasDeletePermission || hasTrashPermission

  const selectingAll = selectAll === SelectAllStatus.AllAvailable
  const deleteIDs = selectingAll ? [] : selectedIDs
  const selectedParentIDs = selectedIDs.map((id) => tree?.rows[String(id)]?.parentID)
  const [firstParentID] = selectedParentIDs
  const sharedParentID = selectedParentIDs.every((id) => id === firstParentID)
    ? firstParentID
    : undefined
  const parentFieldName =
    collectionConfig?.nestedDocs && collectionConfig.hierarchy
      ? collectionConfig.hierarchy.parentFieldName
      : undefined
  const parentField = collectionConfig?.fields.find(
    (field) => field.type === 'relationship' && field.name === parentFieldName,
  )
  const parentPermissions =
    parentField && collectionPermissions
      ? getFieldPermissions({
          collectionPermissions,
          field: parentField,
          operation: 'update',
          parentName: '',
          permissions: collectionPermissions.fields,
        })
      : undefined
  const canMove =
    !selectingAll &&
    !isTrashView &&
    selectedIDs.length > 0 &&
    (!disableBulkEdit || selectedIDs.length === 1) &&
    selectedParentIDs.every((id) => id !== undefined) &&
    parentField?.type === 'relationship' &&
    !parentField.admin?.hidden &&
    !parentField.admin?.readOnly &&
    !fieldIsHiddenOrDisabled(parentField) &&
    collectionPermissions?.update &&
    parentPermissions?.operation &&
    parentPermissions.read

  return (
    <ListSelection_v4
      count={count}
      ListActions={[
        selectAll !== SelectAllStatus.AllAvailable &&
        count < totalDocs &&
        showSelectAllAcrossPages !== false ? (
          <ListSelectionButton
            aria-label={t('general:selectAll', { count: `(${totalDocs})`, label })}
            id="select-all-across-pages"
            key="select-all"
            onClick={() => toggleAll(true)}
          >
            {t('general:selectAll', { count: `(${totalDocs})`, label: '' })}
          </ListSelectionButton>
        ) : null,
      ].filter(Boolean)}
      SelectionActions={[
        canMove && (
          <NestedDocMove
            collection={collectionConfig}
            ids={selectedIDs}
            key={JSON.stringify(selectedIDs)}
            onSuccess={onActionSuccess}
            parentFieldName={parentField.name}
            parentID={sharedParentID}
          />
        ),
        !disableBulkEdit && !isTrashView && (
          <Fragment key="bulk-actions">
            <EditMany
              collection={collectionConfig}
              count={count}
              ids={selectedIDs}
              modalPrefix={modalPrefix}
              onSuccess={onActionSuccess}
              selectAll={selectAll === SelectAllStatus.AllAvailable}
              where={bulkActionWhere}
            />
            <PublishMany
              collection={collectionConfig}
              count={count}
              ids={selectedIDs}
              modalPrefix={modalPrefix}
              onSuccess={onActionSuccess}
              selectAll={selectAll === SelectAllStatus.AllAvailable}
              where={bulkActionWhere}
            />
            <UnpublishMany
              collection={collectionConfig}
              count={count}
              ids={selectedIDs}
              modalPrefix={modalPrefix}
              onSuccess={onActionSuccess}
              selectAll={selectAll === SelectAllStatus.AllAvailable}
              where={bulkActionWhere}
            />
          </Fragment>
        ),
        isTrashView && (
          <RestoreMany
            collection={collectionConfig}
            key="bulk-restore"
            modalPrefix={modalPrefix}
            viewType={viewType}
            where={bulkActionWhere}
          />
        ),
        !disableBulkDelete && canShowDeleteButton && collectionConfig && (
          <DeleteMany
            afterDelete={() => {
              toggleAll()

              void router.replace(
                qs.stringify(
                  {
                    ...parseSearchParams(searchParams),
                    page: selectAll ? '1' : undefined,
                  },
                  { addQueryPrefix: true },
                ),
              )

              clearRouteCache()
            }}
            hasDeletePermission={hasDeletePermission}
            hasTrashPermission={hasTrashPermission}
            key="bulk-delete"
            modalPrefix={modalPrefix}
            search={parseSearchParams(searchParams)?.search as string}
            selections={{
              [collectionConfig.slug]: {
                all: selectingAll,
                ids: deleteIDs,
                totalCount: selectingAll ? count : deleteIDs.length,
              },
            }}
            trash={collectionConfig?.trash}
            viewType={viewType}
            where={bulkActionWhere}
          />
        ),
      ].filter(Boolean)}
    />
  )
}
