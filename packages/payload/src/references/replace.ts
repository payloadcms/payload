import type { BlockPermissions, FieldPermissions, FieldsPermissions } from '../auth/types.js'
import type { Payload, TypedLocale } from '../index.js'
import type { JsonObject, PayloadRequest } from '../types/index.js'
import type {
  AnchorIndexes,
  ReferenceAccessOptions,
  ReferenceSourceAddress,
  ReferenceTarget,
} from './read.js'
import type { ReferenceOccurrence, ReferenceRow } from './types.js'

import { APIError, Forbidden, NotFound } from '../errors/index.js'
import { checkDocumentLockStatus } from '../utilities/checkDocumentLockStatus.js'
import { commitTransaction } from '../utilities/commitTransaction.js'
import { flattenDataByLocale } from '../utilities/flattenDataByLocale.js'
import { getEntityPermissions } from '../utilities/getEntityPermissions/getEntityPermissions.js'
import { hasActiveTransaction, initTransaction } from '../utilities/initTransaction.js'
import { isolateObjectProperty } from '../utilities/isolateObjectProperty.js'
import { killTransaction } from '../utilities/killTransaction.js'
import { resolveValidationLocales } from '../utilities/resolveValidationLocales.js'
import { getReferenceTracking } from './collection.js'
import { referenceTargetKey } from './keys.js'
import {
  getReferenceRequest,
  hasUnanchoredIndex,
  keyForSource,
  readReferenceSource,
  readReferenceTarget,
  readStoredState,
  resolveReference,
  sourceStateStamp,
} from './read.js'
import { iterateReferences } from './scan.js'
import { claimReferenceSource } from './synchronize.js'

export type ReferenceSelection = {
  locale?: TypedLocale
  occurrenceKeys?: string[]
  source: ReferenceSourceAddress
  status: ReferenceRow['sourceStatus']
}

export type ReplaceReferencesOptions = {
  dryRun?: boolean
  from: ReferenceTarget
  selections: ReferenceSelection[]
  to: ReferenceTarget
} & ReferenceAccessOptions

type ReplacementStatus =
  | 'conflict'
  | 'denied'
  | 'invalid'
  | 'locked'
  | 'preview'
  | 'unchanged'
  | 'updated'
type ReplacementResult = {
  count: number
  message?: string
  sourceStatus: ReferenceSelection['status']
  status: ReplacementStatus
} & Pick<ReferenceSelection, 'locale' | 'source'>

function isTarget(target: ReferenceTarget) {
  return (
    typeof target?.collection === 'string' &&
    (typeof target.id === 'number' || typeof target.id === 'string')
  )
}

function groupSelections(selections: ReferenceSelection[]) {
  if (!Array.isArray(selections) || !selections.length || selections.length > 100) {
    throw new APIError('Select between one and 100 reference sources.', 400)
  }
  const groups = new Map<string, ReferenceSelection>()
  let keyCount = 0
  for (const selection of selections) {
    const source = selection?.source
    const hasSource =
      source?.type === 'global'
        ? typeof source.global === 'string'
        : source?.type === 'collection' && isTarget(source)
    const keys = selection?.occurrenceKeys
    if (
      !hasSource ||
      !['draft', 'published'].includes(selection.status) ||
      (selection.locale !== undefined && typeof selection.locale !== 'string') ||
      (keys !== undefined &&
        (!Array.isArray(keys) || !keys.length || keys.some((key) => typeof key !== 'string')))
    ) {
      throw new APIError('Invalid reference selection.', 400)
    }
    keyCount += keys?.length ?? 0
    if (keyCount > 1000) {
      throw new APIError('Select up to 1000 occurrences in a request.', 400)
    }
    const key = JSON.stringify([keyForSource(source), selection.status, selection.locale])
    const previous = groups.get(key)
    groups.set(key, {
      ...selection,
      occurrenceKeys: !previous
        ? keys
        : previous.occurrenceKeys && keys
          ? [...new Set([...previous.occurrenceKeys, ...keys])]
          : undefined,
    })
  }
  return groups.values()
}

function canUpdatePath({ fields, schemaPath }: { fields: FieldsPermissions; schemaPath: string }) {
  let children: FieldsPermissions | undefined = fields
  let blocks: NonNullable<FieldsPermissions[string]['blocks']> | undefined
  for (const part of schemaPath.split('.')) {
    const node: BlockPermissions | FieldPermissions | undefined = children?.[part] ?? blocks?.[part]
    if (!node) {
      // Rich-text adapter subfields enforce their own permissions during the source update.
      break
    }
    if (node.update && !node.update.permission) {
      return false
    }
    children = node.fields
    blocks = 'blocks' in node ? node.blocks : undefined
  }
  return true
}

async function replaceSelection({
  dryRun,
  from,
  overrideAccess,
  req,
  selection,
  to,
}: {
  dryRun: boolean
  from: ReferenceTarget
  overrideAccess: boolean
  req: PayloadRequest
  selection: ReferenceSelection
  to: ReferenceTarget
}): Promise<{ count: number; status: ReplacementStatus }> {
  const { payload } = req
  const { locale, occurrenceKeys, source, status } = selection
  const collection =
    source.type === 'collection' ? payload.collections[source.collection]?.config : undefined
  const global =
    source.type === 'global'
      ? payload.globals.config.find(({ slug }) => slug === source.global)
      : undefined
  const entity = collection ?? global
  const tracking = getReferenceTracking(payload.config)
  if (
    !entity ||
    !tracking?.[source.type === 'collection' ? 'collections' : 'globals'].has(entity.slug) ||
    (req.payloadAPI === 'GraphQL' && (entity.graphQL === false || entity.graphQL?.disableMutations))
  ) {
    throw new NotFound(req.t)
  }
  const effectiveLocale = locale ?? req.locale
  if (
    payload.config.localization &&
    (!effectiveLocale || !payload.config.localization.localeCodes.includes(effectiveLocale))
  ) {
    throw new APIError('Select one configured locale for replacement.', 400)
  }
  if (effectiveLocale) {
    if (payload.config.localization) {
      await resolveValidationLocales({ locale: effectiveLocale, req })
    }
    req.locale = effectiveLocale
  }

  const hasTransaction = !dryRun && (await hasActiveTransaction({ req }))
  await readReferenceTarget({ overrideAccess, req, target: from })
  await readReferenceTarget({ overrideAccess, req, target: to, trackingRequired: false })
  if (hasTransaction) {
    await claimReferenceSource({
      req,
      sourceID: source.type === 'collection' ? source.id : undefined,
      sourceSlug: entity.slug,
      sourceType: source.type,
    })
  }

  const visible = await readReferenceSource({
    locale: effectiveLocale ?? undefined,
    overrideAccess,
    req,
    source,
    status,
  })
  if (!visible) {
    throw new NotFound(req.t)
  }

  const draft = status === 'draft'
  const latest = await readStoredState({ req, source, status: 'draft' })
  const latestStatus =
    typeof latest?._status === 'object' ? latest?._status?.[effectiveLocale!] : latest?._status
  if (!draft && latestStatus === 'draft') {
    throw new APIError('A newer draft must be resolved before changing the published source.', 409)
  }
  const stored = draft ? latest : await readStoredState({ req, source, status: 'published' })
  if (
    !stored ||
    (draft && latestStatus !== 'draft') ||
    ('deletedAt' in stored && stored.deletedAt)
  ) {
    throw new APIError('The selected source state has changed.', 409)
  }

  const permissions = overrideAccess
    ? undefined
    : await getEntityPermissions({
        blockReferencesPermissions: {},
        data: visible,
        fetchData: true,
        operations: ['update'],
        req,
        ...(source.type === 'collection'
          ? { id: source.id, entity: collection!, entityType: 'collection' as const }
          : { id: undefined, entity: global!, entityType: 'global' as const }),
      })
  if (permissions && !permissions.update?.permission) {
    throw new Forbidden(req.t)
  }

  const anchorIndexes: AnchorIndexes = new WeakMap()
  const requested =
    occurrenceKeys && new Map(occurrenceKeys.map((key) => [key.split('.')[0]!, key]))
  let stamp: string | undefined
  const fromKey = referenceTargetKey(from)
  const toKey = referenceTargetKey(to)
  const found = new Set<string>()
  const changes: ReferenceOccurrence[] = []
  const available = iterateReferences({
    data: stored,
    fields: entity.fields,
    req,
    targets: new Set([from.collection, to.collection]),
  })
  for (const row of available) {
    if (row.locale && row.locale !== effectiveLocale) {
      continue
    }
    if (requested && !requested.has(row.occurrenceKey)) {
      continue
    }
    const target = row.targetKey === fromKey ? from : row.targetKey === toKey ? to : undefined
    if (
      !target ||
      !resolveReference({ anchorIndexes, doc: visible, locator: row.locator, target })
    ) {
      continue
    }
    found.add(row.occurrenceKey)
    if (row.targetKey !== fromKey || fromKey === toKey) {
      continue
    }
    if (requested && hasUnanchoredIndex(row.locator)) {
      stamp ??= sourceStateStamp({ req, source, status, stored })
      const expected = requested.get(row.occurrenceKey)!.split('.')[status === 'published' ? 1 : 2]
      if (expected !== stamp) {
        throw new APIError('The selected location has changed.', 409)
      }
    }
    if (!row.locator.relationTo.includes(to.collection)) {
      throw new APIError('A selected field does not accept the replacement collection.', 400)
    }
    if (permissions && !canUpdatePath({ fields: permissions.fields, schemaPath: row.schemaPath })) {
      throw new Forbidden(req.t)
    }
    if (changes.length === 1000) {
      throw new APIError('Select up to 1000 occurrences in one source.', 400)
    }
    changes.push(row)
  }
  if (requested && found.size !== requested.size) {
    throw new APIError('A selected occurrence is unavailable or has changed.', 409)
  }
  if (!changes.length) {
    return { count: 0, status: 'unchanged' }
  }
  const flattened: JsonObject =
    effectiveLocale && payload.config.localization
      ? flattenDataByLocale({
          configBlockReferences: payload.config.blocks,
          docWithLocales: stored,
          fields: entity.fields,
          locale: effectiveLocale,
        })
      : stored
  const patch: JsonObject = {}
  for (const row of changes) {
    const { locator } = row
    const resolved = resolveReference({ anchorIndexes, doc: flattened, locator, target: from })
    if (!resolved) {
      throw new APIError('A selected location has changed.', 409)
    }
    resolved.parent[resolved.key] = to.id
    if (locator.polymorphic) {
      resolved.parent.relationTo = to.collection
    }
    const field = locator.path[0]!
    patch[field] = flattened[field]
  }
  if (dryRun || !hasTransaction) {
    await checkDocumentLockStatus({
      ...(source.type === 'collection'
        ? { id: source.id, collectionSlug: source.collection }
        : { globalSlug: source.global }),
      overrideLock: false,
      releaseLock: false,
      req,
    })
    if (!dryRun) {
      throw new APIError('Replacing references requires database transactions.', 409)
    }
    return { count: changes.length, status: 'preview' }
  }
  const options = {
    data: patch,
    depth: 0,
    draft,
    locale: effectiveLocale as TypedLocale,
    overrideAccess,
    overrideLock: false,
    publishAllLocales: false,
    req,
  }
  const updated =
    source.type === 'collection'
      ? await payload.update({ ...options, id: source.id, collection: source.collection })
      : await payload.updateGlobal({ ...options, slug: source.global })
  if (
    changes.some(
      ({ locator }) => !resolveReference({ anchorIndexes, doc: updated, locator, target: to }),
    )
  ) {
    throw new APIError('The source update did not save all selected references.', 409)
  }
  return { count: changes.length, status: 'updated' }
}

export async function replaceReferences(payload: Payload, options: ReplaceReferencesOptions) {
  if (
    !isTarget(options.from) ||
    !isTarget(options.to) ||
    (options.dryRun !== undefined && typeof options.dryRun !== 'boolean')
  ) {
    throw new APIError('Invalid reference replacement request.', 400)
  }
  const selections = Array.from(groupSelections(options.selections))
  const overrideAccess = options.overrideAccess ?? false
  const req = await getReferenceRequest(payload, options)
  const firstLocaleReq = isolateObjectProperty(req, ['locale', 'fallbackLocale'])
  firstLocaleReq.locale = selections[0]?.locale ?? req.locale
  const from = await readReferenceTarget({
    overrideAccess,
    req: firstLocaleReq,
    target: options.from,
  })
  const to = await readReferenceTarget({
    overrideAccess,
    req: firstLocaleReq,
    target: options.to,
    trackingRequired: false,
  })
  const dryRun = options.dryRun !== false
  const results: ReplacementResult[] = []
  let count = 0
  for (const selection of selections) {
    if (from.collection === to.collection && from.id === to.id) {
      results.push({
        count: 0,
        locale: selection.locale,
        source: selection.source,
        sourceStatus: selection.status,
        status: 'unchanged',
      })
      continue
    }
    const itemReq = isolateObjectProperty(req, ['locale', 'fallbackLocale', 'transactionID'])
    let ownsTransaction = !dryRun && (await initTransaction(itemReq))
    if (!dryRun && !itemReq.transactionID && payload.db.beginReferenceTransaction) {
      const transactionID = await payload.db.beginReferenceTransaction()
      if (transactionID != null) {
        itemReq.transactionID = transactionID
        ownsTransaction = true
      }
    }
    try {
      const result = await replaceSelection({
        dryRun,
        from,
        overrideAccess,
        req: itemReq,
        selection,
        to,
      })
      if (ownsTransaction) {
        await commitTransaction(itemReq)
      }
      count += result.count
      results.push({
        ...result,
        locale: selection.locale,
        source: selection.source,
        sourceStatus: selection.status,
      })
    } catch (error) {
      if (ownsTransaction) {
        await killTransaction(itemReq)
      } else if (!dryRun && req.transactionID) {
        // A caller-owned transaction must be rolled back by its owner.
        throw error
      }
      if (!(error instanceof APIError)) {
        throw error
      }
      const status: ReplacementStatus =
        error.status === 403 || error.status === 404
          ? 'denied'
          : error.status === 423
            ? 'locked'
            : error.status === 409
              ? 'conflict'
              : 'invalid'
      results.push({
        count: 0,
        locale: selection.locale,
        message: error.message,
        source: selection.source,
        sourceStatus: selection.status,
        status,
      })
    }
  }
  return { count, dryRun, results }
}
