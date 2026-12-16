import type { Payload, PayloadRequest } from '../types/index.js'
import type { ReferenceID, ReferenceRow, ReferenceSource } from './types.js'

import { commitTransaction } from '../utilities/commitTransaction.js'
import { createPayloadRequest } from '../utilities/createPayloadRequest.js'
import { initTransaction } from '../utilities/initTransaction.js'
import { killTransaction } from '../utilities/killTransaction.js'
import { getReferenceTracking, referencesCollectionSlug } from './collection.js'
import { synchronizeReferences } from './synchronize.js'

export type ReindexReferencesOptions = {
  batchSize?: number
  collections?: string[]
  globals?: string[]
  req?: Partial<PayloadRequest>
}

export async function isReferenceIndexComplete({ req }: { req: PayloadRequest }): Promise<boolean> {
  const key = getReferenceTracking(req.payload.config)?.completionKey
  return (
    !key ||
    Boolean(
      await req.payload.db.findOne({
        collection: referencesCollectionSlug,
        req,
        select: { id: true },
        where: { edgeKey: { equals: key } },
      }),
    )
  )
}

export async function reindexReferences({
  batchSize = 100,
  collections,
  globals,
  payload,
  req: incomingReq,
}: { payload: Payload } & ReindexReferencesOptions) {
  if (!Number.isSafeInteger(batchSize) || batchSize < 1 || batchSize > 1000) {
    throw new RangeError('Reference batchSize must be an integer between 1 and 1000.')
  }
  const tracking = getReferenceTracking(payload.config)
  const result = { changed: 0, failed: 0, processed: 0 }
  if (!tracking) {
    return result
  }
  const req = await createPayloadRequest({ payload, req: incomingReq })
  const sourceCollections = collections ?? (globals ? [] : [...tracking.collections])
  const sourceGlobals = globals ?? (collections ? [] : [...tracking.globals])
  const full = !collections && !globals
  for (const slug of sourceCollections) {
    if (!tracking.collections.has(slug)) {
      throw new Error(`Unknown reference source collection: ${slug}`)
    }
  }
  for (const slug of sourceGlobals) {
    if (!tracking.globals.has(slug)) {
      throw new Error(`Unknown reference source global: ${slug}`)
    }
  }

  async function processSource(source: ReferenceSource) {
    const ownsTransaction = await initTransaction(req)
    try {
      const changed = await synchronizeReferences({ ...source, req })
      if (ownsTransaction) {
        await commitTransaction(req)
      }
      result.processed++
      if (changed) {
        result.changed++
      }
    } catch (err) {
      if (ownsTransaction) {
        await killTransaction(req)
      } else if (req.transactionID) {
        // The caller owns this transaction and must roll it back.
        throw err
      }
      result.failed++
      payload.logger.error({ err, msg: 'Could not reindex reference source.', source })
    }
  }

  for (const sourceSlug of new Set(sourceCollections)) {
    const entity = payload.collections[sourceSlug]!.config
    if (!tracking.fields.has(entity)) {
      await payload.db.deleteMany({
        collection: referencesCollectionSlug,
        req,
        where: {
          and: [{ sourceType: { equals: 'collection' } }, { sourceSlug: { equals: sourceSlug } }],
        },
      })
      continue
    }
    let cursor: ReferenceID | undefined
    while (true) {
      const { docs } = await payload.db.find({
        collection: sourceSlug,
        limit: batchSize,
        pagination: false,
        req,
        select: { id: true },
        sort: 'id',
        where: cursor === undefined ? undefined : { id: { greater_than: cursor } },
      })
      for (const { id } of docs) {
        await processSource({ sourceID: id, sourceSlug, sourceType: 'collection' })
      }
      if (docs.length < batchSize) {
        break
      }
      cursor = docs.at(-1)!.id
    }
  }
  for (const sourceSlug of new Set(sourceGlobals)) {
    const entity = payload.config.globals.find(({ slug }) => slug === sourceSlug)!
    if (!tracking.fields.has(entity)) {
      await payload.db.deleteMany({
        collection: referencesCollectionSlug,
        req,
        where: {
          and: [{ sourceType: { equals: 'global' } }, { sourceSlug: { equals: sourceSlug } }],
        },
      })
      continue
    }
    await processSource({ sourceSlug, sourceType: 'global' })
  }
  // A failed delete or an older writer can leave rows for sources that no longer exist.
  // Advance by source key so a source with many occurrences cannot occupy successive pages.
  for (const sourceSlug of new Set(sourceCollections)) {
    let cursor: string | undefined
    const limit = Math.min(batchSize, 64)
    while (true) {
      const { docs } = await payload.db.find<ReferenceRow>({
        collection: referencesCollectionSlug,
        limit,
        pagination: false,
        req,
        select: { sourceID: true, sourceKey: true },
        sort: 'sourceKey',
        where: {
          and: [
            { sourceType: { equals: 'collection' } },
            { sourceSlug: { equals: sourceSlug } },
            ...(cursor ? [{ sourceKey: { greater_than: cursor } }] : []),
          ],
        },
      })
      const ids = [...new Set(docs.map((row) => row.sourceID!))]
      if (ids.length) {
        const existing = await payload.db.find({
          collection: sourceSlug,
          limit: ids.length,
          pagination: false,
          req,
          select: { id: true },
          where: { id: { in: ids } },
        })
        const existingIDs = new Set(existing.docs.map((row) => row.id))
        for (const id of ids.filter((id) => !existingIDs.has(id))) {
          await processSource({ sourceID: id, sourceSlug, sourceType: 'collection' })
        }
      }
      if (docs.length < limit) {
        break
      }
      cursor = docs.at(-1)!.sourceKey
    }
  }
  if (full && result.failed === 0) {
    for (const sourceType of ['collection', 'global'] as const) {
      const enabled = sourceType === 'collection' ? tracking.collections : tracking.globals
      let cursor: string | undefined
      while (true) {
        const { values } = await payload.db.findDistinct({
          collection: referencesCollectionSlug,
          field: 'sourceSlug',
          limit: 64,
          req,
          sort: 'sourceSlug',
          where: {
            and: [
              { sourceType: { equals: sourceType } },
              ...(cursor ? [{ sourceSlug: { greater_than: cursor } }] : []),
            ],
          },
        })
        for (const { sourceSlug } of values) {
          if (!enabled.has(sourceSlug)) {
            await payload.db.deleteMany({
              collection: referencesCollectionSlug,
              req,
              where: {
                and: [
                  { sourceType: { equals: sourceType } },
                  { sourceSlug: { equals: sourceSlug } },
                ],
              },
            })
          }
        }
        if (values.length < 64) {
          break
        }
        cursor = values.at(-1)!.sourceSlug
      }
    }
    const edgeKey = tracking.completionKey
    // A completion record has neither a source address nor an occurrence target.
    await payload.db.deleteMany({
      collection: referencesCollectionSlug,
      req,
      where: {
        and: [
          { sourceType: { exists: false } },
          { revision: { exists: false } },
          { edgeKey: { not_equals: edgeKey } },
        ],
      },
    })
    await payload.db.writeReferenceRows!({
      collection: referencesCollectionSlug,
      deleteKeys: [],
      req,
      rows: [{ edgeKey }],
    })
  }
  return result
}
