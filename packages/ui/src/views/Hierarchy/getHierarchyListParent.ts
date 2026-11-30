import type { CurrentHierarchyItem } from 'payload'

import { docAccessOperation } from 'payload'
import { isNumber } from 'payload/shared'

import type { RenderListViewArgs } from '../List/index.js'

export async function getHierarchyListParent({
  initPageResult: { collectionConfig, req },
  searchParams,
}: Pick<RenderListViewArgs, 'initPageResult' | 'searchParams'>) {
  const { payload, user } = req

  const isHierarchyCollection = Boolean(collectionConfig?.hierarchy)
  const hierarchyParentFieldName =
    typeof collectionConfig?.hierarchy === 'object'
      ? (collectionConfig.hierarchy.parentFieldName ?? 'parent')
      : 'parent'
  let hierarchyParentId: null | number | string = null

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

  if (collectionConfig?.hierarchy && hierarchyParentId !== null) {
    const collectionSlug = collectionConfig.slug
    try {
      const currentHierarchyDoc = await payload.findByID({
        id: hierarchyParentId,
        collection: collectionSlug,
        depth: 0,
        disableErrors: true,
        joins: false,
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

  return {
    currentHierarchyItem,
    hierarchyParentFieldName,
    hierarchyParentId,
    isHierarchyCollection,
  }
}
