import type {
  JsonObject,
  SanitizedGlobalConfig,
  TypeWithVersion,
  UpdateGlobalVersionArgs,
} from 'payload'

import { buildVersionGlobalFields } from 'payload'
import toSnakeCase from 'to-snake-case'

import type { DrizzleAdapter } from './types.js'

import { getVersionToUpdate } from './queries/getVersionToUpdate.js'
import { upsertRow } from './upsertRow/index.js'
import { getPrimaryDb } from './utilities/getPrimaryDb.js'
import { getTransaction } from './utilities/getTransaction.js'

export async function updateGlobalVersion<T extends JsonObject = JsonObject>(
  this: DrizzleAdapter,
  {
    id,
    global,
    locale,
    req,
    returning,
    select,
    versionData,
    where: whereArg,
  }: UpdateGlobalVersionArgs<T>,
): Promise<TypeWithVersion<T>> {
  const globalConfig: SanitizedGlobalConfig = this.payload.globals.config.find(
    ({ slug }) => slug === global,
  )

  const tableName = this.tableNameMap.get(
    `_${toSnakeCase(globalConfig.slug)}${this.versionsSuffix}`,
  )

  const fields = buildVersionGlobalFields(this.payload.config, globalConfig, true)

  const db = getPrimaryDb(this, await getTransaction(this, req))
  const target = await getVersionToUpdate({
    id,
    adapter: this,
    db,
    fields,
    locale,
    tableName,
    where: whereArg,
  })

  if (!target) {
    return null
  }

  const result = await upsertRow<TypeWithVersion<T>>({
    id: target.id,
    adapter: this,
    data: versionData,
    db,
    fields,
    globalSlug: global,
    ignoreResult: returning === false,
    operation: 'update',
    req,
    select,
    tableName,
    where: target.where,
  })

  if (returning === false) {
    return null
  }

  return result
}
