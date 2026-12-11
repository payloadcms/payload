import type { ListQuery, QueryPreset, SanitizedCollectionPermission } from 'payload'

import {
  isNumber,
  transformColumnsToPreferences,
  transformColumnsToSearchParams,
} from 'payload/shared'

import type { RenderListViewArgs } from './index.js'

import { getDocumentPermissions } from '../../utilities/getDocumentPermissions.js'
import { resolveListPreferences } from './resolveListPreferences.js'

export async function getListViewQuery({
  hasTreeLayout = false,
  initPageResult,
  overrideEntityVisibility,
  query: queryFromArgs,
}: { hasTreeLayout?: boolean } & Pick<
  RenderListViewArgs,
  'initPageResult' | 'overrideEntityVisibility' | 'query'
>) {
  const {
    collectionConfig,
    collectionConfig: { slug: collectionSlug },
    permissions,
    req,
    visibleEntities,
  } = initPageResult
  const { payload, query: queryFromReq, user } = req

  if (
    !collectionConfig ||
    !permissions?.collections?.[collectionSlug]?.read ||
    (!visibleEntities.collections.includes(collectionSlug) && !overrideEntityVisibility)
  ) {
    throw new Error('not-found')
  }

  const query: ListQuery = { ...(queryFromArgs || queryFromReq) }

  query.queryByGroup =
    query?.queryByGroup && typeof query.queryByGroup === 'string'
      ? JSON.parse(query.queryByGroup)
      : query?.queryByGroup

  const { collectionPreferences, isSavedTreeLayout } = await resolveListPreferences({
    collectionSlug,
    hasTreeLayout,
    query,
    req,
  })

  let queryPreset: QueryPreset | undefined
  let queryPresetPermissions: SanitizedCollectionPermission | undefined =
    permissions?.collections?.['payload-query-presets']

  const activePreset = isSavedTreeLayout ? query.preset : collectionPreferences?.preset

  if (activePreset) {
    try {
      queryPreset = (await payload.findByID({
        id: activePreset,
        collection: 'payload-query-presets',
        depth: 0,
        overrideAccess: false,
        user,
      })) as QueryPreset

      if (queryPreset) {
        queryPresetPermissions = (
          await getDocumentPermissions({
            id: queryPreset.id,
            collectionConfig: req.payload.collections['payload-query-presets'].config,
            data: queryPreset,
            req,
          })
        )?.docPermissions
      }
    } catch (err) {
      req.payload.logger.error(`Error fetching query preset or preset permissions: ${err}`)
    }
  }

  query.preset = queryPreset?.id
  if (queryPreset?.where && !query.where) {
    query.where = queryPreset.where
  }
  query.groupBy =
    query.groupBy ??
    queryPreset?.groupBy ??
    (isSavedTreeLayout ? undefined : collectionPreferences?.groupBy)

  const columnPreference = query.columns
    ? transformColumnsToPreferences(query.columns)
    : (queryPreset?.columns ?? collectionPreferences?.columns)
  query.columns = transformColumnsToSearchParams(columnPreference)

  query.page = isNumber(query?.page) ? Number(query.page) : 0

  query.limit =
    (isSavedTreeLayout && isNumber(query.limit) ? Number(query.limit) : undefined) ||
    collectionPreferences?.limit ||
    collectionConfig.admin.pagination.defaultLimit

  query.sort =
    (isSavedTreeLayout ? query.sort : undefined) ||
    collectionPreferences?.sort ||
    (typeof collectionConfig.defaultSort === 'string' ? collectionConfig.defaultSort : undefined)

  const baseFilterConstraint = await (
    collectionConfig.admin?.baseFilter ?? collectionConfig.admin?.baseListFilter
  )?.({
    limit: query.limit,
    page: query.page,
    req,
    sort: Array.isArray(query.sort) ? query.sort.join(',') : query.sort,
  })

  return {
    baseFilter: baseFilterConstraint,
    collectionPreferences,
    columnPreference,
    query,
    queryPreset,
    queryPresetPermissions,
  }
}
