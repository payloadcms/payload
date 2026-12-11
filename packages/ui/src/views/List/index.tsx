import type {
  AdminViewServerProps,
  Column,
  CurrentHierarchyItem,
  HierarchyViewData,
  ListQuery,
  ListViewClientProps,
  ListViewGroup,
  ListViewServerPropsOnly,
  NestedDocRow,
  PaginatedDocs,
  PayloadComponent,
} from 'payload'

import { canReadNestedDocsTree, docAccessOperation, getNestedDocsTreeMetadata } from 'payload'
import {
  appendDateTimezoneSelectFields,
  combineWhereConstraints,
  isNumber,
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
  HydrateHierarchyProvider,
  HydratePreferences,
  ListQueryProvider,
} from '../../exports/client/index.js'
/* eslint-enable payload/no-imports-from-exports-dir */
import { getColumns } from '../../utilities/getColumns.js'
import { getDocumentThumbnailPopulate } from '../../utilities/getDocumentThumbnailPopulate.js'
import { getDocumentThumbnailSelect } from '../../utilities/getDocumentThumbnailSelect.js'
import { renderFilters, renderTable } from '../../utilities/renderTable.js'
import { enrichDocsWithVersionStatus } from './enrichDocsWithVersionStatus.js'
import { getDocumentLayout } from './getDocumentLayout.js'
import { getListViewProps } from './getListViewProps.js'
import { getListViewQuery } from './getListViewQuery.js'
import { getNestedDocsRootWhere } from './getNestedDocsRootWhere.js'
import { handleGroupBy } from './handleGroupBy.js'
import { handleHierarchy } from './handleHierarchy.js'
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
    searchParams,
    trash,
    viewType,
  } = args

  const { collectionConfig, permissions, req } = initPageResult
  const { i18n, payload, user } = req
  const hasTreeLayout =
    canReadNestedDocsTree({ collectionConfig }) && viewType === 'list' && !drawerSlug

  const {
    baseFilter: baseFilterConstraint,
    collectionPreferences,
    columnPreference,
    query,
    queryPreset,
    queryPresetPermissions,
  } = await getListViewQuery({ ...args, hasTreeLayout })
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

  const documentLayout =
    collectionPreferences?.documentLayout === 'tree' && hasTreeLayout
      ? 'tree'
      : getDocumentLayout({ collectionConfig, collectionPreferences })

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

  const isHierarchyCollection = Boolean(collectionConfig.hierarchy) && !collectionConfig.nestedDocs
  const hierarchyParentFieldName =
    typeof collectionConfig.hierarchy === 'object'
      ? (collectionConfig.hierarchy.parentFieldName ?? 'parent')
      : 'parent'
  const isHierarchyView = viewType === 'hierarchy'
  const nestedDocsRootWhere = getNestedDocsRootWhere({
    documentLayout,
    parentFieldName: hierarchyParentFieldName,
    query,
    where: whereWithMergedSearch,
  })
  const shouldLoadNestedDocsTree = Boolean(nestedDocsRootWhere)
  let hierarchyParentId: null | number | string = null

  // Check for hierarchy parent param
  if (isHierarchyCollection) {
    const parentParam = searchParams?.[hierarchyParentFieldName]
    if (parentParam === '' || parentParam === 'null' || parentParam === undefined) {
      hierarchyParentId = null
    } else if (typeof parentParam === 'string') {
      hierarchyParentId =
        payload.db.defaultIDType === 'number' && isNumber(parentParam)
          ? Number(parentParam)
          : parentParam
    }
  }

  let currentHierarchyItem: CurrentHierarchyItem | undefined

  if (isHierarchyCollection && hierarchyParentId !== null) {
    try {
      const currentHierarchyDoc = await payload.findByID({
        id: hierarchyParentId,
        collection: collectionSlug,
        depth: 0,
        disableErrors: true,
        overrideAccess: false,
        req,
        user,
      })

      if (currentHierarchyDoc) {
        const { update: hasUpdatePermission } = await docAccessOperation({
          id: currentHierarchyDoc.id,
          collection: { config: collectionConfig },
          data: currentHierarchyDoc,
          req,
        })
        const titleFieldName = collectionConfig.admin?.useAsTitle || 'id'

        currentHierarchyItem = {
          id: currentHierarchyDoc.id,
          hasUpdatePermission: Boolean(hasUpdatePermission),
          title: String(currentHierarchyDoc[titleFieldName] || currentHierarchyDoc.id),
        }
      }
    } catch (err) {
      payload.logger.warn({ err, msg: `Could not resolve hierarchy item: ${hierarchyParentId}` })
    }
  }

  // Hierarchy data for client-side rendering
  let hierarchyData: HierarchyViewData | undefined
  let nestedDocRows: Record<string, NestedDocRow> | undefined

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
        limit: shouldLoadNestedDocsTree
          ? Math.min(100, Math.max(1, Number(query.limit) || 10))
          : query?.limit
            ? Number(query.limit)
            : undefined,
        locale: req.locale,
        overrideAccess: false,
        page: shouldLoadNestedDocsTree ? 1 : query?.page ? Number(query.page) : undefined,
        populate: thumbnailPopulate,
        req,
        select,
        sort: query?.sort,
        trash,
        user,
        where: nestedDocsRootWhere ?? whereWithMergedSearch,
      })

      if (shouldLoadNestedDocsTree) {
        ;({ rows: nestedDocRows } = await getNestedDocsTreeMetadata({
          data,
          findArgs: {
            collection: collectionSlug,
            depth: thumbnailFieldName ? 1 : 0,
            draft: true,
            fallbackLocale: false,
            includeLockStatus: true,
            limit: data.limit,
            locale: req.locale,
            populate: thumbnailPopulate,
            select,
            sort: query.sort,
            where: whereWithMergedSearch,
          },
          parentFieldName: hierarchyParentFieldName,
          req,
        }))
      }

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
        nestedDocRows,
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

  // Resolve hierarchy data for the hierarchy list view.
  if (isHierarchyCollection && isHierarchyView) {
    // Extract typeFilter from searchParams (comma-separated list of collection slugs)
    const typeFilterParam = searchParams?.typeFilter
    const typeFilter =
      typeof typeFilterParam === 'string' && typeFilterParam.length > 0
        ? typeFilterParam.split(',')
        : undefined

    hierarchyData = await handleHierarchy({
      baseFilter: baseFilterConstraint,
      collectionConfig,
      collectionSlug,
      parentId: hierarchyParentId,
      permissions,
      req,
      search: typeof query?.search === 'string' ? query.search : undefined,
      typeFilter,
      user,
    })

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
  const GridIcon =
    !isInDrawer || (isHierarchyCollection && isHierarchyView)
      ? renderCollectionIcon({
          collectionConfig,
          importMap: payload.importMap,
          placement: 'grid-card',
        })
      : undefined
  const NameCellIcon =
    isHierarchyCollection && isHierarchyView
      ? renderCollectionIcon({
          collectionConfig,
          importMap: payload.importMap,
          placement: 'table-cell',
        })
      : undefined
  const MoveDrawerIcon =
    isHierarchyCollection && isHierarchyView
      ? renderCollectionIcon({
          collectionConfig,
          importMap: payload.importMap,
          placement: 'move-drawer',
        })
      : undefined
  const relatedCollectionIcons: NonNullable<ListViewClientProps['relatedCollectionIcons']> = {}
  for (const slug of Object.keys(hierarchyData?.relatedDocumentsByCollection ?? {})) {
    const config = payload.collections[slug].config
    relatedCollectionIcons[slug] = {
      GridIcon: renderCollectionIcon({
        collectionConfig: config,
        importMap: payload.importMap,
        placement: 'grid-card',
      }),
      NameCellIcon: renderCollectionIcon({
        collectionConfig: config,
        importMap: payload.importMap,
        placement: 'table-cell',
      }),
    }
  }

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
      baseFilter: baseFilterConstraint,
      columnState,
      currentHierarchyItem,
      documentURLs,
      GridIcon,
      groupedData,
      hasTreeLayout,
      hierarchyData,
      MoveDrawerIcon,
      NameCellIcon,
      nestedDocExpanded: shouldLoadNestedDocsTree
        ? (Array.isArray(query?.treeExpanded) ? query.treeExpanded : [query?.treeExpanded]).filter(
            (value): value is string => typeof value === 'string',
          )
        : undefined,
      nestedDocRows,
      queryPreset,
      queryPresetPermissions,
      relatedCollectionIcons: hierarchyData ? relatedCollectionIcons : undefined,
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
          <Fragment>
            <HydrateHierarchyProvider
              allowedCollections={hierarchyData?.allowedCollections}
              baseFilter={baseFilterConstraint}
              collectionSlug={collectionSlug}
              expandedNodes={hierarchyData?.breadcrumbs?.slice(0, -1).map((b) => b.id)}
              parent={hierarchyData?.parent}
              parentFieldName={
                typeof collectionConfig.hierarchy === 'object'
                  ? collectionConfig.hierarchy?.parentFieldName
                  : undefined
              }
              tableData={data}
              treeLimit={
                typeof collectionConfig.hierarchy === 'object'
                  ? collectionConfig.hierarchy?.admin?.treeLimit
                  : undefined
              }
              typeFieldName={
                typeof collectionConfig.hierarchy === 'object' &&
                collectionConfig.hierarchy?.collectionSpecific &&
                typeof collectionConfig.hierarchy.collectionSpecific === 'object'
                  ? collectionConfig.hierarchy.collectionSpecific.fieldName
                  : undefined
              }
            />
            {RenderedListViewComponent}
          </Fragment>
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
