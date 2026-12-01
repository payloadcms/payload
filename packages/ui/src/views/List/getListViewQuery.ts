import type {
  CollectionPreferences,
  ColumnPreference,
  ListQuery,
  QueryPreset,
  SanitizedCollectionPermission,
  Where,
} from 'payload'

import {
  isNumber,
  transformColumnsToPreferences,
  transformColumnsToSearchParams,
} from 'payload/shared'

import type { RenderListViewArgs } from './index.js'

import { getDocumentPermissions } from '../../utilities/getDocumentPermissions.js'
import { upsertPreferences } from '../../utilities/upsertPreferences.js'

export async function getListViewQuery({
  initPageResult,
  overrideEntityVisibility,
  query: queryFromArgs,
}: Pick<RenderListViewArgs, 'initPageResult' | 'overrideEntityVisibility' | 'query'>) {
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

  const query: ListQuery = queryFromArgs || queryFromReq

  const sortFromQuery = query?.sort

  const columnsFromQuery: ColumnPreference[] = transformColumnsToPreferences(query?.columns)

  query.queryByGroup =
    query?.queryByGroup && typeof query.queryByGroup === 'string'
      ? JSON.parse(query.queryByGroup)
      : query?.queryByGroup

  const collectionPreferences = await upsertPreferences<CollectionPreferences>({
    key: `collection-${collectionSlug}`,
    req,
    value: {
      columns: columnsFromQuery,
      groupBy: query?.groupBy,
      limit: isNumber(query?.limit) ? Number(query.limit) : undefined,
      preset: query?.preset,
      sort: query?.sort as string,
    },
  })

  let queryPreset: QueryPreset | undefined
  let queryPresetPermissions: SanitizedCollectionPermission | undefined =
    permissions?.collections?.['payload-query-presets']

  if (collectionPreferences?.preset) {
    try {
      queryPreset = (await payload.findByID({
        id: collectionPreferences?.preset,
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
  query.groupBy = query.groupBy ?? queryPreset?.groupBy ?? collectionPreferences?.groupBy

  const columnPreference = query.columns
    ? transformColumnsToPreferences(query.columns)
    : (queryPreset?.columns ?? collectionPreferences?.columns)
  query.columns = transformColumnsToSearchParams(columnPreference)

  query.page = isNumber(query?.page) ? Number(query.page) : 0

  query.limit = collectionPreferences?.limit || collectionConfig.admin.pagination.defaultLimit

  const defaultSort =
    typeof collectionConfig.defaultSort === 'string' ? collectionConfig.defaultSort : undefined

  query.sort = collectionPreferences?.sort || defaultSort

  // The base filter receives the sort, so it must be resolved again if the sort changes
  const getBaseFilter = async (sort: string | undefined): Promise<undefined | Where> =>
    (collectionConfig.admin?.baseFilter ?? collectionConfig.admin?.baseListFilter)?.({
      limit: query.limit,
      page: query.page,
      req,
      sort,
    })

  const baseFilterConstraint = await getBaseFilter(query.sort)

  // A sort saved in the user's preferences can outlive its field, e.g. after the field becomes virtual.
  // Only such a saved sort may be swapped for the default sort when it cannot be queried.
  const canFallBackToDefaultSort = Boolean(
    !sortFromQuery && collectionPreferences?.sort && query.sort !== defaultSort,
  )

  return {
    baseFilter: baseFilterConstraint,
    canFallBackToDefaultSort,
    collectionPreferences,
    columnPreference,
    defaultSort,
    getBaseFilter,
    query,
    queryPreset,
    queryPresetPermissions,
  }
}
