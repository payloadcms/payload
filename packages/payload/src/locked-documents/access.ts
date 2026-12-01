import type { Access } from '../config/types.js'
import type { JsonObject, PayloadRequest } from '../types/index.js'

import { defaultAccess } from '../auth/defaultAccess.js'
import { executeAccess } from '../auth/executeAccess.js'
import { combineQueries } from '../database/combineQueries.js'

type LockTarget = {
  collection?: string
  global?: string
  id?: number | string
}

const targetOf = (lock: JsonObject): LockTarget => {
  const document: unknown = lock.document
  const global = typeof lock.globalSlug === 'string' ? lock.globalSlug : undefined

  if (typeof document !== 'object' || document === null) {
    return { global }
  }

  const collection: unknown = Reflect.get(document, 'relationTo')
  const value: unknown = Reflect.get(document, 'value')
  const id: unknown = typeof value === 'object' && value !== null ? Reflect.get(value, 'id') : value

  return {
    id: typeof id === 'string' || typeof id === 'number' ? id : undefined,
    collection: typeof collection === 'string' ? collection : undefined,
    global,
  }
}

/**
 * Whether the user may update the locked document or global, so whether they may lock it,
 * take over its lock or release it.
 */
const canUpdateTarget = async ({
  req,
  target,
}: {
  req: PayloadRequest
  target: LockTarget
}): Promise<boolean> => {
  if (target.collection && target.id !== undefined) {
    const collectionConfig = req.payload.collections[target.collection]?.config

    if (!collectionConfig) {
      return false
    }

    const result = await executeAccess(
      { id: target.id, slug: target.collection, disableErrors: true, req },
      collectionConfig.access.update,
    )

    if (typeof result !== 'object') {
      return Boolean(result)
    }

    const { totalDocs } = await req.payload.db.count({
      collection: target.collection,
      req,
      where: combineQueries({ id: { equals: target.id } }, result),
    })

    return totalDocs > 0
  }

  if (target.global) {
    const globalConfig = req.payload.config.globals.find(({ slug }) => slug === target.global)

    if (!globalConfig) {
      return false
    }

    return Boolean(
      await executeAccess(
        { slug: target.global, disableErrors: true, req },
        globalConfig.access.update,
      ),
    )
  }

  return false
}

/**
 * Creating, taking over and releasing a lock: only for users who may update what it locks.
 * Otherwise a user who may only read a document could release someone else's lock, and two
 * people would then save the same document at once.
 */
export const changeLockAccess =
  (lockedDocumentsSlug: string): Access =>
  async ({ id, data, req }) => {
    if (!defaultAccess({ req })) {
      return false
    }

    const changesTarget =
      typeof data === 'object' && data !== null && ('document' in data || 'globalSlug' in data)

    if (changesTarget && !(await canUpdateTarget({ req, target: targetOf(data) }))) {
      return false
    }

    if (id === undefined) {
      // A create names its target in `data`; a change by `where` can't be checked per lock.
      return changesTarget
    }

    const lock = await req.payload.db.findOne<{ id: number | string } & JsonObject>({
      collection: lockedDocumentsSlug,
      req,
      where: { id: { equals: id } },
    })

    if (!lock) {
      return true
    }

    return canUpdateTarget({ req, target: targetOf(lock) })
  }
