import type { CollectionPreferences, ListViewServerPropsOnly, PaginatedDocs } from 'payload'

import { formatAdminURL } from 'payload/shared'

import type { RenderListViewArgs } from './index.js'

import { getDocumentPermissions } from '../../utilities/getDocumentPermissions.js'
import { renderListViewSlots } from './renderListViewSlots.js'

export async function getListViewProps({
  args,
  collectionPreferences,
  data,
  documentLayout,
  limit,
}: {
  args: RenderListViewArgs
  collectionPreferences: CollectionPreferences
  data: PaginatedDocs
  documentLayout: NonNullable<CollectionPreferences['documentLayout']>
  limit: number
}) {
  const {
    disableBulkDelete,
    disableBulkEdit,
    disableQueryPresets,
    enableRowSelections,
    initPageResult,
    params,
    searchParams,
    user: userWithReadAccess,
    viewType,
  } = args
  const { collectionConfig, locale: fullLocale, permissions, req } = initPageResult
  const { i18n, payload } = req
  const collectionSlug = collectionConfig.slug
  const adminRoute = payload.config.routes.admin

  const staticDescription =
    typeof collectionConfig.admin.description === 'function'
      ? collectionConfig.admin.description({ t: i18n.t })
      : collectionConfig.admin.description

  const newDocumentURL = formatAdminURL({
    adminRoute,
    path: `/collections/${collectionSlug}/create`,
  })

  const hasCreatePermission = permissions?.collections?.[collectionSlug]?.create

  const { hasDeletePermission, hasTrashPermission } = await getDocumentPermissions({
    collectionConfig,
    // Empty object serves as base for computing differentiated trash/delete permissions
    data: {},
    req,
  })

  // Check if there's a notFound query parameter (document ID that wasn't found)
  const notFoundDocId = typeof searchParams?.notFound === 'string' ? searchParams.notFound : null

  const serverProps: ListViewServerPropsOnly = {
    collectionConfig,
    data,
    i18n,
    limit,
    listPreferences: collectionPreferences,
    listSearchableFields: collectionConfig.admin.listSearchableFields,
    locale: fullLocale,
    params,
    payload,
    permissions,
    searchParams,
    server: req.server,
    user: userWithReadAccess,
  }

  const sharedSlotProps = {
    collectionSlug,
    hasCreatePermission,
    hasDeletePermission,
    hasTrashPermission,
    newDocumentURL,
    viewType,
  }
  const listViewSlots = await renderListViewSlots({
    clientProps: sharedSlotProps,
    collectionConfig,
    description: staticDescription,
    notFoundDocId,
    payload,
    req,
    serverProps,
  })

  return {
    clientProps: {
      ...listViewSlots,
      ...sharedSlotProps,
      disableBulkDelete: collectionConfig.disableBulkDelete ?? disableBulkDelete,
      disableBulkEdit: collectionConfig.disableBulkEdit ?? disableBulkEdit,
      disableQueryPresets,
      documentLayout,
      enableRowSelections,
      listPreferences: collectionPreferences,
    },
    serverProps,
  }
}
