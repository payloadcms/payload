import { randomUUID } from 'node:crypto'

import type { TypeWithID } from '../collections/config/types.js'
import type { JsonObject, PayloadRequest } from '../types/index.js'
import type { ReferenceOccurrence, ReferenceRow, ReferenceSource } from './types.js'

import { hasDraftsEnabled } from '../utilities/getVersionsConfig.js'
import { parseDocumentID } from '../utilities/parseDocumentID.js'
import { getQueryDraftsSelect } from '../versions/drafts/getQueryDraftsSelect.js'
import { getReferenceTracking, referencesCollectionSlug } from './collection.js'
import { referenceHash, referenceSourceKey, referenceTargetKey } from './keys.js'
import { scanReferences } from './scan.js'

function matchesStatus({
  doc,
  locale,
  status,
}: {
  doc: JsonObject
  locale?: string
  status: 'draft' | 'published'
}) {
  if (typeof doc._status === 'object' && doc._status !== null) {
    return locale ? doc._status[locale] === status : Object.values(doc._status).includes(status)
  }
  return (doc._status ?? 'published') === status
}

function canonicalSource({
  req,
  source,
}: {
  req: PayloadRequest
  source: ReferenceSource
}): ReferenceSource {
  return source.sourceType === 'collection'
    ? {
        ...source,
        sourceID: parseDocumentID({
          id: source.sourceID,
          collectionSlug: source.sourceSlug,
          payload: req.payload,
        }),
      }
    : source
}

/** Write the same key as every normal save and reindex of this source before reading its data. */
export async function claimReferenceSource({
  req,
  ...address
}: { req: PayloadRequest } & ReferenceSource) {
  const source = canonicalSource({ req, source: address })
  const edgeKey = 'source-' + referenceSourceKey(source)
  const revision = randomUUID()
  await req.payload.db.writeReferenceRows!({
    collection: referencesCollectionSlug,
    deleteKeys: [],
    req,
    rows: [{ edgeKey, revision, sourceAddress: source }],
  })
  return { edgeKey, revision }
}

export async function synchronizeReferences({
  req,
  ...address
}: { req: PayloadRequest } & ReferenceSource): Promise<boolean> {
  const tracking = getReferenceTracking(req.payload.config)
  const { sourceSlug, sourceType } = address
  if (!tracking || !tracking[sourceType === 'global' ? 'globals' : 'collections'].has(sourceSlug)) {
    return false
  }
  const { payload } = req
  const source = canonicalSource({ req, source: address })
  const { sourceID } = source
  const entity =
    sourceType === 'global'
      ? payload.config.globals.find(({ slug }) => slug === sourceSlug)
      : payload.collections[sourceSlug]?.config
  const select = entity && tracking.fields.get(entity)
  if (!entity || !select) {
    return false
  }

  for (let attempt = 0; attempt < 5; attempt++) {
    const claim = await claimReferenceSource({ req, ...source })
    const changed = await applyCurrentSource()
    if (req.transactionID) {
      return changed
    }
    const latestClaim = await payload.db.findOne({
      collection: referencesCollectionSlug,
      req,
      select: { id: true },
      where: {
        and: [{ edgeKey: { equals: claim.edgeKey } }, { revision: { equals: claim.revision } }],
      },
    })
    if (latestClaim) {
      return changed
    }
    // A transactionless writer claimed the same source. Re-read it before another diff.
  }
  throw new Error('The reference source changed repeatedly. Retry this operation.')

  async function applyCurrentSource() {
    const sourceKey = referenceSourceKey(source)
    const doc =
      sourceType === 'global'
        ? await payload.db.findGlobal<JsonObject>({ slug: sourceSlug, req, select })
        : await payload.db.findOne<JsonObject & TypeWithID>({
            collection: sourceSlug,
            req,
            select,
            where: { id: { equals: sourceID } },
          })
    const expected = new Map<string, Omit<ReferenceRow, 'id'>>()
    const add = (data: JsonObject, sourceStatus: ReferenceRow['sourceStatus']) => {
      if (data.deletedAt) {
        return
      }
      for (const occurrence of scanReferences({
        data,
        fields: entity!.fields,
        req,
        targets: tracking!.targets,
      })) {
        if (matchesStatus({ doc: data, locale: occurrence.locale, status: sourceStatus })) {
          const edgeKey = referenceHash([
            sourceKey,
            sourceStatus,
            occurrence.occurrenceKey,
            occurrence.targetKey,
          ])
          expected.set(edgeKey, { ...source, ...occurrence, edgeKey, sourceKey, sourceStatus })
        }
      }
    }
    if (doc && !doc.deletedAt) {
      add(doc, 'published')
    }
    if ((sourceType === 'global' || doc) && !doc?.deletedAt && hasDraftsEnabled(entity!)) {
      const version =
        sourceType === 'global'
          ? await payload.db.findGlobalVersions({
              global: sourceSlug,
              limit: 1,
              pagination: false,
              req,
              select: getQueryDraftsSelect({ select }),
              where: { latest: { equals: true } },
            })
          : await payload.db.findVersions({
              collection: sourceSlug,
              limit: 1,
              pagination: false,
              req,
              select: getQueryDraftsSelect({ select }),
              where: { and: [{ latest: { equals: true } }, { parent: { equals: sourceID } }] },
            })
      const latest = version.docs[0]?.version
      if (latest) {
        add(latest, 'draft')
      }
    }

    const obsolete: string[] = []
    let cursor: string | undefined
    const pageSize = 250
    while (true) {
      const { docs } = await payload.db.find<ReferenceRow>({
        collection: referencesCollectionSlug,
        limit: pageSize,
        pagination: false,
        req,
        select: { edgeKey: true, locator: true, schemaPath: true },
        sort: 'edgeKey',
        where: {
          and: [
            { sourceKey: { equals: sourceKey } },
            ...(cursor ? [{ edgeKey: { greater_than: cursor } }] : []),
          ],
        },
      })
      for (const stored of docs) {
        const row = expected.get(stored.edgeKey)
        if (!row) {
          obsolete.push(stored.edgeKey)
        } else if (sameLocation(stored, row)) {
          expected.delete(stored.edgeKey)
        }
      }
      if (docs.length < pageSize) {
        break
      }
      cursor = docs.at(-1)!.edgeKey
    }
    const rows = [...expected.values()]
    if (!rows.length && !obsolete.length) {
      return false
    }
    await payload.db.writeReferenceRows!({
      collection: referencesCollectionSlug,
      deleteKeys: obsolete,
      req,
      rows,
    })
    return true
  }
}

function sameLocation(stored: ReferenceOccurrence, expected: ReferenceOccurrence) {
  // Databases can return JSON object keys in a different order. Compare the path parts explicitly.
  const a = stored.locator
  const b = expected.locator
  return (
    stored.schemaPath === expected.schemaPath &&
    a.version === b.version &&
    a.locale === b.locale &&
    a.localeIndex === b.localeIndex &&
    a.polymorphic === b.polymorphic &&
    JSON.stringify(a.path) === JSON.stringify(b.path) &&
    JSON.stringify(a.relationTo) === JSON.stringify(b.relationTo) &&
    a.anchors.length === b.anchors.length &&
    a.anchors.every(
      (anchor, i) => anchor.id === b.anchors[i]!.id && anchor.index === b.anchors[i]!.index,
    )
  )
}

/** SQL foreign keys may clear some incoming relationships, while embedded JSON references survive. */
export async function synchronizeDeletedReferenceTarget({
  req,
  sourceID,
  sourceSlug,
}: {
  req: PayloadRequest
  sourceID: number | string
  sourceSlug: string
}) {
  if (!getReferenceTracking(req.payload.config)?.targets.has(sourceSlug)) {
    return
  }
  const targetKey = referenceTargetKey({
    id: parseDocumentID({ id: sourceID, collectionSlug: sourceSlug, payload: req.payload }),
    collection: sourceSlug,
  })
  let cursor: string | undefined
  while (true) {
    const { docs } = await req.payload.db.find<ReferenceRow>({
      collection: referencesCollectionSlug,
      limit: 100,
      pagination: false,
      req,
      sort: 'sourceKey',
      where: {
        and: [
          { targetKey: { equals: targetKey } },
          ...(cursor ? [{ sourceKey: { greater_than: cursor } }] : []),
        ],
      },
    })
    for (const row of new Map(docs.map((row) => [row.sourceKey, row])).values()) {
      await synchronizeReferences({
        req,
        sourceID: row.sourceID,
        sourceSlug: row.sourceSlug,
        sourceType: row.sourceType,
      })
    }
    if (docs.length < 100) {
      return
    }
    cursor = docs.at(-1)!.sourceKey
  }
}
