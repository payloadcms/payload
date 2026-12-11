import type {
  HierarchyViewData,
  ListViewClientProps,
  PaginatedDocs,
  SanitizedCollectionConfig,
  Where,
} from 'payload'
import type { ReactNode } from 'react'

import React from 'react'

import type { RenderListViewArgs } from '../List/index.js'

import { renderCollectionIcon } from '../../elements/CollectionIcon/index.server.js'
import { RenderServerComponent } from '../../elements/RenderServerComponent/index.js'
/* eslint-disable payload/no-imports-from-exports-dir -- Server component must reference exports/client bundle for proper client boundary in prod builds */
import {
  HierarchyListView,
  HydrateAuthProvider,
  HydrateHierarchyProvider,
  HydratePreferences,
} from '../../exports/client/index.js'
/* eslint-enable payload/no-imports-from-exports-dir */
import { getDocumentLayout } from '../List/getDocumentLayout.js'
import { getListViewProps } from '../List/getListViewProps.js'
import { getListViewQuery } from '../List/getListViewQuery.js'
import { getHierarchyListParent } from './getHierarchyListParent.js'
import { handleHierarchy } from './handleHierarchy.js'

export async function renderHierarchyListView(args: RenderListViewArgs): Promise<ReactNode> {
  const { collectionConfig, permissions, req } = args.initPageResult
  const { baseFilter, collectionPreferences, query } = await getListViewQuery(args)
  const { currentHierarchyItem, hierarchyParentId } = await getHierarchyListParent(args)
  const { hierarchyData, icons } = await getHierarchyListData({
    args,
    baseFilter,
    parentID: hierarchyParentId,
    search: query.search,
  })

  const data = hierarchyData.childrenData
  const { clientProps, serverProps } = await getListViewProps({
    args,
    collectionPreferences,
    data,
    documentLayout: getDocumentLayout({ collectionConfig, collectionPreferences }),
    limit: query.limit,
  })

  return (
    <>
      <HydrateAuthProvider permissions={permissions} />
      <HydratePreferences
        collectionSlug={collectionConfig.slug}
        preferences={collectionPreferences}
      />
      <HydrateHierarchyList
        baseFilter={baseFilter}
        collectionConfig={collectionConfig}
        data={data}
        hierarchyData={hierarchyData}
      >
        {RenderServerComponent({
          clientProps: {
            ...clientProps,
            baseFilter,
            columnState: [],
            currentHierarchyItem,
            hierarchyData,
            ...icons,
            Table: null,
          } satisfies ListViewClientProps,
          Component: HierarchyListView,
          importMap: req.payload.importMap,
          key: `list-view-${collectionConfig.slug}-hierarchy`,
          serverProps,
        })}
      </HydrateHierarchyList>
    </>
  )
}

export async function getHierarchyListData({
  args,
  baseFilter,
  parentID,
  search,
}: {
  args: RenderListViewArgs
  baseFilter?: null | Where
  parentID: null | number | string
  search?: unknown
}) {
  const { collectionConfig, permissions, req } = args.initPageResult
  const { slug: collectionSlug, hierarchy } = collectionConfig
  const typeFilterParam = args.searchParams?.typeFilter
  const typeFilter =
    typeof typeFilterParam === 'string' ? typeFilterParam.split(',').filter(Boolean) : undefined

  const hierarchyData = await handleHierarchy({
    baseFilter,
    collectionConfig,
    collectionSlug,
    parentId: parentID,
    permissions,
    req,
    search: typeof search === 'string' ? search : undefined,
    shouldLoadJoinedDocuments: !args.drawerSlug,
    typeFilter,
    user: req.user,
  })

  const { importMap } = req.payload
  const iconArgs = { collectionConfig, importMap }
  const relatedCollectionSlugs =
    hierarchyData.joinedDocuments && typeof hierarchy === 'object'
      ? Object.keys(hierarchy.relatedCollections ?? {}).filter(
          (slug) => permissions?.collections?.[slug]?.read,
        )
      : Object.keys(hierarchyData.relatedDocumentsByCollection)

  const relatedCollectionIcons: NonNullable<ListViewClientProps['relatedCollectionIcons']> = {}
  for (const slug of relatedCollectionSlugs) {
    const relatedConfig = req.payload.collections[slug]?.config
    if (!relatedConfig || slug === collectionSlug) {
      continue
    }

    const relatedIconArgs = { collectionConfig: relatedConfig, importMap }
    relatedCollectionIcons[slug] = {
      GridIcon: renderCollectionIcon({ ...relatedIconArgs, placement: 'grid-card' }),
      NameCellIcon: renderCollectionIcon({ ...relatedIconArgs, placement: 'table-cell' }),
    }
  }

  return {
    hierarchyData,
    icons: {
      GridIcon: renderCollectionIcon({ ...iconArgs, placement: 'grid-card' }),
      MoveDrawerIcon: renderCollectionIcon({ ...iconArgs, placement: 'move-drawer' }),
      NameCellIcon: renderCollectionIcon({ ...iconArgs, placement: 'table-cell' }),
      relatedCollectionIcons,
    },
  }
}

export function HydrateHierarchyList({
  baseFilter,
  children,
  collectionConfig,
  data,
  hierarchyData,
}: {
  baseFilter?: null | Where
  children: ReactNode
  collectionConfig: SanitizedCollectionConfig
  data: PaginatedDocs
  hierarchyData?: HierarchyViewData
}) {
  const hierarchy =
    typeof collectionConfig.hierarchy === 'object' ? collectionConfig.hierarchy : undefined

  return (
    <>
      <HydrateHierarchyProvider
        allowedCollections={hierarchyData?.allowedCollections}
        baseFilter={baseFilter}
        collectionSlug={collectionConfig.slug}
        expandedNodes={hierarchyData?.breadcrumbs.slice(0, -1).map(({ id }) => id)}
        parent={hierarchyData?.parent}
        parentFieldName={hierarchy?.parentFieldName}
        tableData={data}
        treeLimit={hierarchy?.admin?.treeLimit}
        typeFieldName={
          hierarchy?.collectionSpecific ? hierarchy.collectionSpecific.fieldName : undefined
        }
      />
      {children}
    </>
  )
}
