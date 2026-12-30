import type {
  JsonObject,
  SanitizedCollectionConfig,
  TypeWithVersion,
  UpdateVersionArgs,
} from 'payload'

import { buildVersionCollectionFields } from 'payload'
import toSnakeCase from 'to-snake-case'

import type { DrizzleAdapter } from './types.js'

import { updateVersionRow } from './queries/updateVersionRow.js'
import { getPrimaryDb } from './utilities/getPrimaryDb.js'
import { getTransaction } from './utilities/getTransaction.js'

export async function updateVersion<T extends JsonObject = JsonObject>(
  this: DrizzleAdapter,
  {
    id,
    collection,
    locale,
    req,
    returning,
    select,
    versionData,
    where: whereArg,
  }: UpdateVersionArgs<T>,
): Promise<TypeWithVersion<T>> {
  const collectionConfig: SanitizedCollectionConfig = this.payload.collections[collection].config
  const tableName = this.tableNameMap.get(
    `_${toSnakeCase(collectionConfig.slug)}${this.versionsSuffix}`,
  )

  const fields = buildVersionCollectionFields(this.payload.config, collectionConfig, true)

  const db = getPrimaryDb(this, await getTransaction(this, req))
  const result = await updateVersionRow<TypeWithVersion<T>>({
    id,
    adapter: this,
    collectionSlug: collection,
    data: versionData,
    db,
    fields,
    ignoreResult: returning === false,
    joinQuery: false,
    locale,
    req,
    select,
    tableName,
    where: whereArg,
  })

  if (returning === false) {
    return null
  }

  return result
}
