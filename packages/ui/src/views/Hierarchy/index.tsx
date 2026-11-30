import type React from 'react'

import type { RenderListViewArgs } from '../List/index.js'

import { renderListView } from '../List/index.js'
import { renderHierarchyListView } from './renderHierarchyListView.js'

type RenderHierarchyViewArgs = {
  redirectAfterRestore?: boolean
} & Omit<RenderListViewArgs, 'enableRowSelections'>

export const HierarchyView: React.FC<RenderHierarchyViewArgs> = async (args) => {
  try {
    const listArgs: RenderListViewArgs = {
      ...args,
      enableRowSelections: true,
      viewType: 'hierarchy',
    }
    const collection = args.initPageResult.collectionConfig
    const customList =
      args.ComponentOverride ?? collection?.admin.components?.views?.list?.Component

    if (customList) {
      const { List } = await renderListView(listArgs)
      return List
    }

    return await renderHierarchyListView(listArgs)
  } catch (error) {
    if (error.message === 'not-found') {
      args.initPageResult.req.server.notFound()
    }
    console.error(error) // eslint-disable-line no-console
  }
}
