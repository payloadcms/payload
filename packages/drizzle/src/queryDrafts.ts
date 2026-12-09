import type { QueryDrafts, SanitizedCollectionConfig } from 'payload'

import { buildVersionCollectionFields, combineQueries } from 'payload'
import toSnakeCase from 'to-snake-case'

import type { DrizzleAdapter } from './types.js'

import { findMany } from './find/findMany.js'

export const queryDrafts: QueryDrafts = async function queryDrafts(
  this: DrizzleAdapter,
  {
    collection,
    joins,
    limit,
    locale,
    page = 1,
    pagination,
    req,
    select,
    sort,
    versionIDsByDocument,
    where,
  },
) {
  const collectionConfig: SanitizedCollectionConfig = this.payload.collections[collection].config
  const tableName = this.tableNameMap.get(
    `_${toSnakeCase(collectionConfig.slug)}${this.versionsSuffix}`,
  )
  const fields = buildVersionCollectionFields(this.payload.config, collectionConfig, true)

  const combinedWhere = combineQueries({ latest: { equals: true } }, where)
  const versionJoins =
    joins &&
    Object.fromEntries(
      Object.entries(joins).map(([joinPath, joinQuery]) => [`version.${joinPath}`, joinQuery]),
    )

  const result = await findMany({
    adapter: this,
    collectionSlug: collection,
    fields,
    joins: versionJoins,
    limit,
    locale,
    page,
    pagination,
    req,
    select,
    sort,
    tableName,
    versions: true,
    where: combinedWhere,
  })

  return {
    ...result,
    docs: result.docs.map((doc) => {
      const draft = {
        id: doc.parent,
        ...doc.version,
      }

      versionIDsByDocument?.set(draft, doc.id)
      return draft
    }),
  }
}
