import type {
  AdminViewServerProps,
  Column,
  ListQuery,
  ListViewClientProps,
  ListViewGroup,
  ListViewServerPropsOnly,
  PaginatedDocs,
  PayloadComponent,
} from 'payload'

import {
  appendDateTimezoneSelectFields,
  combineWhereConstraints,
  mergeListSearchAndWhere,
} from 'payload/shared'
import React, { Fragment } from 'react'

import { renderCollectionIcon } from '../../elements/CollectionIcon/index.server.js'
import { RenderServerComponent } from '../../elements/RenderServerComponent/index.js'
/* eslint-disable payload/no-imports-from-exports-dir -- Server component must reference exports/client bundle for proper client boundary in prod builds */
import {
  DefaultListView,
  HierarchyListView,
  HydrateAuthProvider,
  HydratePreferences,
  ListQueryProvider,
} from '../../exports/client/index.js'
/* eslint-enable payload/no-imports-from-exports-dir */
import { getColumns } from '../../utilities/getColumns.js'
import { getDocumentThumbnailPopulate } from '../../utilities/getDocumentThumbnailPopulate.js'
import { getDocumentThumbnailSelect } from '../../utilities/getDocumentThumbnailSelect.js'
import { renderFilters, renderTable } from '../../utilities/renderTable.js'
import { getHierarchyListParent } from '../Hierarchy/getHierarchyListParent.js'
import { getHierarchyListData, HydrateHierarchyList } from '../Hierarchy/renderHierarchyListView.js'
import { enrichDocsWithVersionStatus } from './enrichDocsWithVersionStatus.js'
import { getDocumentLayout } from './getDocumentLayout.js'
import { getListViewProps } from './getListViewProps.js'
import { getListViewQuery } from './getListViewQuery.js'
import { handleGroupBy } from './handleGroupBy.js'
import { resolveAllFilterOptions } from './resolveAllFilterOptions.js'
import { resolveDocumentListItemURL } from './resolveDocumentListItemURL.js'
import { transformColumnsToSelect } from './transformColumnsToSelect.js'
import './index.css'

/**
 * @internal
 */
export type RenderListViewArgs = {
  /**
   * Allows providing your own list view component. This will override the default list view component and
   * the collection's configured list view component (if any).
   */
  ComponentOverride?:
    | PayloadComponent
    | React.ComponentType<ListViewClientProps | (ListViewClientProps & ListViewServerPropsOnly)>
  customCellProps?: Record<string, any>
  disableBulkDelete?: boolean
  disableBulkEdit?: boolean
  disableQueryPresets?: boolean
  drawerSlug?: string
  enableRowSelections: boolean
  overrideEntityVisibility?: boolean
  /**
   * If not ListQuery is provided, `req.query` will be used.
   */
  query?: ListQuery
  redirectAfterDelete?: boolean
  redirectAfterDuplicate?: boolean
  /**
   * @experimental This prop is subject to change in future releases.
   */
  trash?: boolean
} & AdminViewServerProps

/**
 * This function is responsible for rendering
 * the list view on the server for both:
 *  - default list view
 *  - list view within drawers
 *
 * @internal
 */
export const renderListView = async (
  args: RenderListViewArgs,
): Promise<{
  List: React.ReactNode
}> => {
  const {
    clientConfig,
    ComponentOverride,
    customCellProps,
    drawerSlug,
    enableRowSelections,
    initPageResult,
    trash,
    viewType,
  } = args

  const { collectionConfig, permissions, req } = initPageResult
  const { i18n, payload, user } = req

  const {
    baseFilter: baseFilterConstraint,
    collectionPreferences,
    columnPreference,
    query,
    queryPreset,
    queryPresetPermissions,
  } = await getListViewQuery(args)
  const { slug: collectionSlug } = collectionConfig

  let whereWithMergedSearch = mergeListSearchAndWhere({
    collectionConfig,
    search: typeof query?.search === 'string' ? query.search : undefined,
    where: combineWhereConstraints([query?.where, baseFilterConstraint]),
  })

  if (trash === true) {
    whereWithMergedSearch = {
      and: [
        whereWithMergedSearch,
        {
          deletedAt: {
            exists: true,
          },
        },
      ],
    }
  }

  let Table: React.ReactNode | React.ReactNode[] = null
  let groupedData: ListViewGroup[] | undefined
  let columnState: Column[] = []
  let data: PaginatedDocs = {
    // no results default
    docs: [],
    hasNextPage: false,
    hasPrevPage: false,
    limit: query.limit,
    nextPage: null,
    page: 1,
    pagingCounter: 0,
    prevPage: null,
    totalDocs: 0,
    totalPages: 0,
  }

  const clientCollectionConfig = clientConfig.collections.find((c) => c.slug === collectionSlug)

  const columns = getColumns({
    clientConfig,
    collectionConfig: clientCollectionConfig,
    collectionSlug,
    columns: columnPreference,
    i18n,
    permissions,
  })

  /** Automatically force select active columns. */
  const select = getDocumentThumbnailSelect({
    collectionConfig,
    select: transformColumnsToSelect(columns),
  })

  /** Grid cards need their title, timestamp, and thumbnail regardless of visible table columns. */
  if (collectionConfig.admin.useAsTitle) {
    select[collectionConfig.admin.useAsTitle] = true
  }
  select.updatedAt = true

  /** Force select `useAsTitle` for accessible row-selection labels, even if its column is hidden. */
  if (enableRowSelections && collectionConfig.admin.useAsTitle) {
    select[collectionConfig.admin.useAsTitle] = true
  }

  /** Force select hierarchy scope so parent cells can validate destinations independently of visible columns. */
  if (
    typeof collectionConfig.hierarchy === 'object' &&
    collectionConfig.hierarchy.collectionSpecific
  ) {
    select[collectionConfig.hierarchy.collectionSpecific.fieldName] = true
  }

  const documentLayout = getDocumentLayout({ collectionConfig, collectionPreferences })

  /** Populate only the configured thumbnail relationship for flat collection grids. */
  const thumbnailFieldName =
    documentLayout === 'grid' && viewType !== 'hierarchy'
      ? collectionConfig.admin.useAsThumbnail
      : undefined
  const thumbnailPopulate = thumbnailFieldName
    ? getDocumentThumbnailPopulate({ collectionConfig, collections: payload.config.collections })
    : undefined

  if (thumbnailFieldName) {
    select[thumbnailFieldName] = true
  }

  /** Force select `_tz` siblings for any timezone-enabled date fields in select */
  appendDateTimezoneSelectFields({
    fields: collectionConfig.flattenedFields,
    select,
  })

  /** Force select `_order` for orderable collections — OrderableTable needs it to compute reorder targets */
  if (collectionConfig.orderable === true) {
    select._order = true
  }

  /** Force select `_status` for drafts-enabled collections — needed by `enrichDocsWithVersionStatus` and `formatDocURL` */
  if (collectionConfig.versions?.drafts) {
    select._status = true
  }

  const {
    currentHierarchyItem,
    hierarchyParentFieldName,
    hierarchyParentId,
    isHierarchyCollection,
  } = await getHierarchyListParent(args)
  const isHierarchyView = viewType === 'hierarchy'

  try {
    if (query.groupBy) {
      ;({ columnState, data, groupedData, Table } = await handleGroupBy({
        clientCollectionConfig,
        clientConfig,
        collectionConfig,
        collectionSlug,
        columns,
        customCellProps,
        drawerSlug,
        enableRowSelections,
        fieldPermissions: permissions?.collections?.[collectionSlug]?.fields,
        hierarchyParentFieldName:
          isHierarchyCollection && !drawerSlug && viewType === 'list'
            ? hierarchyParentFieldName
            : undefined,
        query,
        req,
        select,
        thumbnailFieldName,
        thumbnailPopulate,
        trash,
        user,
        viewType,
        where: whereWithMergedSearch,
      }))

      // Enrich documents with correct display status for drafts
      data = await enrichDocsWithVersionStatus({
        collectionConfig,
        data,
        req,
      })
    } else {
      data = await req.payload.find({
        collection: collectionSlug,
        depth: thumbnailFieldName ? 1 : 0,
        draft: true,
        fallbackLocale: false,
        includeLockStatus: true,
        limit: query?.limit ? Number(query.limit) : undefined,
        locale: req.locale,
        overrideAccess: false,
        page: query?.page ? Number(query.page) : undefined,
        populate: thumbnailPopulate,
        req,
        select,
        sort: query?.sort,
        trash,
        user,
        where: whereWithMergedSearch,
      })

      // Enrich documents with correct display status for drafts
      data = await enrichDocsWithVersionStatus({
        collectionConfig,
        data,
        req,
      })
      ;({ columnState, Table } = renderTable({
        clientCollectionConfig,
        collectionConfig,
        columns,
        customCellProps,
        data,
        drawerSlug,
        enableRowSelections,
        fieldPermissions: permissions?.collections?.[collectionSlug]?.fields,
        hierarchyParentFieldName:
          isHierarchyCollection && !drawerSlug && viewType === 'list'
            ? hierarchyParentFieldName
            : undefined,
        i18n: req.i18n,
        orderableFieldName: collectionConfig.orderable === true ? '_order' : undefined,
        payload: req.payload,
        query,
        req,
        useAsTitle: collectionConfig.admin.useAsTitle,
        viewType,
      }))
    }
  } catch (err) {
    if (err.name !== 'QueryError') {
      // QueryErrors are expected when a user filters by a field they do not have access to
      req.payload.logger.error({
        err,
        msg: `There was an error fetching the list view data for collection ${collectionSlug}`,
      })
      throw err
    }
  }

  const hierarchyList =
    isHierarchyCollection && isHierarchyView
      ? await getHierarchyListData({
          args,
          baseFilter: baseFilterConstraint,
          parentID: hierarchyParentId,
          search: query.search,
        })
      : undefined
  const hierarchyData = hierarchyList?.hierarchyData

  if (hierarchyData) {
    data = hierarchyData.childrenData
  }

  const renderedFilters = renderFilters(collectionConfig.fields, req.payload.importMap)

  const resolvedFilterOptions = await resolveAllFilterOptions({
    fields: collectionConfig.fields,
    req,
  })

  const { clientProps, serverProps } = await getListViewProps({
    args,
    collectionPreferences,
    data,
    documentLayout,
    limit: query.limit,
  })

  const isInDrawer = Boolean(drawerSlug)
  const GridIcon = hierarchyList
    ? hierarchyList.icons.GridIcon
    : isInDrawer
      ? undefined
      : renderCollectionIcon({
          collectionConfig,
          importMap: payload.importMap,
          placement: 'grid-card',
        })
  const documentURLs =
    !isInDrawer && !isHierarchyView && collectionConfig.admin.formatDocURL
      ? Object.fromEntries(
          (groupedData ? groupedData.flatMap((group) => group.data.docs) : data.docs).map((doc) => [
            doc.id,
            resolveDocumentListItemURL({
              collectionSlug,
              doc,
              formatDocURL: collectionConfig.admin.formatDocURL,
              hierarchyParentFieldName: isHierarchyCollection
                ? hierarchyParentFieldName
                : undefined,
              req,
              viewType,
            }),
          ]),
        )
      : undefined

  // Needed to prevent: Only plain objects can be passed to Client Components from Server Components. Objects with toJSON methods are not supported. Convert it manually to a simple value before passing it to props.
  // Is there a way to avoid this? The `where` object is already seemingly plain, but is not bc it originates from the params.
  query.where = query?.where ? JSON.parse(JSON.stringify(query?.where || {})) : undefined

  const RenderedListViewComponent = RenderServerComponent({
    clientProps: {
      ...clientProps,
      ...hierarchyList?.icons,
      baseFilter: baseFilterConstraint,
      columnState,
      currentHierarchyItem,
      documentURLs,
      GridIcon,
      groupedData,
      hierarchyData,
      queryPreset,
      queryPresetPermissions,
      renderedFilters,
      resolvedFilterOptions,
      Table,
    } satisfies ListViewClientProps,
    Component: ComponentOverride ?? collectionConfig?.admin?.components?.views?.list?.Component,
    Fallback: viewType === 'hierarchy' ? HierarchyListView : DefaultListView,
    importMap: payload.importMap,
    key: `list-view-${collectionSlug}-${viewType}`,
    serverProps,
  })

  return {
    List: (
      <Fragment>
        <HydrateAuthProvider permissions={permissions} />
        <HydratePreferences collectionSlug={collectionSlug} preferences={collectionPreferences} />
        {isHierarchyView ? (
          <HydrateHierarchyList
            baseFilter={baseFilterConstraint}
            collectionConfig={collectionConfig}
            data={data}
            hierarchyData={hierarchyData}
          >
            {RenderedListViewComponent}
          </HydrateHierarchyList>
        ) : (
          <ListQueryProvider
            baseFilter={baseFilterConstraint}
            collectionSlug={collectionSlug}
            data={data}
            modifySearchParams={!isInDrawer}
            orderableFieldName={collectionConfig.orderable === true ? '_order' : undefined}
            query={query}
          >
            {RenderedListViewComponent}
          </ListQueryProvider>
        )}
      </Fragment>
    ),
  }
}

export const ListView: React.FC<RenderListViewArgs> = async (args) => {
  try {
    const { List: RenderedList } = await renderListView({ ...args, enableRowSelections: true })
    return RenderedList
  } catch (error) {
    if (error.message === 'not-found') {
      args.initPageResult.req.server.notFound()
    } else {
      console.error(error) // eslint-disable-line no-console
    }
  }
}
