import { isDeepStrictEqual } from 'node:util'

import type { SanitizedCollectionConfig, TypeWithID } from '../collections/config/types.js'
import type { JsonObject, PayloadRequest, Where } from '../types/index.js'
import type { HierarchyDeletionCandidate } from './mergeHierarchyDeletionCandidates.js'

import { executeAccess } from '../auth/executeAccess.js'
import { cloneWhere } from '../database/cloneWhere.js'
import { combineQueries } from '../database/combineQueries.js'
import { isNestedRelationshipQuery } from '../database/isNestedRelationshipQuery.js'
import { validateQueryPaths } from '../database/queryValidation/validateQueryPaths.js'
import { sanitizeWhereQuery } from '../database/sanitizeWhereQuery.js'
import { QueryError } from '../errors/QueryError.js'
import { appendNonTrashedFilter } from '../utilities/appendNonTrashedFilter.js'
import { hasDraftsEnabled } from '../utilities/getVersionsConfig.js'
import { isolateObjectProperty } from '../utilities/isolateObjectProperty.js'
import { mergeListSearchAndWhere } from '../utilities/mergeListSearchAndWhere.js'
import { appendVersionToQueryKey } from '../versions/drafts/appendVersionToQueryKey.js'
import { getQueryDraftsSelect } from '../versions/drafts/getQueryDraftsSelect.js'
import { getQueryDraftsSort } from '../versions/drafts/getQueryDraftsSort.js'
import { mergeHierarchyDeletionCandidates } from './mergeHierarchyDeletionCandidates.js'

type PreviewDocument = { deletedAt?: string } & JsonObject & TypeWithID
export type CandidateResult = { documents: Map<string, HierarchyDeletionCandidate> }

export async function findPreviewChildren({
  collection,
  limit,
  req,
  where,
}: {
  collection: SanitizedCollectionConfig
  limit: number
  req: PayloadRequest
  where: Where
}): Promise<CandidateResult> {
  const findArgs = {
    collection: collection.slug,
    depth: 0,
    limit,
    overrideAccess: true,
    pagination: false,
    req,
    select: { id: true, deletedAt: true } as const,
    sort: 'id',
    trash: true,
    where,
  }
  const stored = await req.payload.find(findArgs)
  const latest = hasDraftsEnabled(collection)
    ? await req.payload.find({ ...findArgs, draft: true })
    : null
  const documents = mergeHierarchyDeletionCandidates({
    documents: [...stored.docs, ...(latest?.docs ?? [])],
  })

  return { documents }
}

export async function findPreviewAssignments({
  id,
  collection,
  excludedIDs,
  fieldName,
  limit,
  onlyUntrashed,
  req,
}: {
  collection: SanitizedCollectionConfig
  excludedIDs: (number | string)[]
  fieldName: string
  id: number | string
  limit: number
  onlyUntrashed: boolean
  req: PayloadRequest
}): Promise<CandidateResult> {
  const allLocalesReq = isolateObjectProperty(req, 'locale')
  allLocalesReq.locale = 'all'
  const query = { collection: collection.slug, locale: 'all' as const, req: allLocalesReq }
  const relationWhere: Where = excludedIDs.length
    ? { and: [{ [fieldName]: { equals: id } }, { id: { not_in: excludedIDs } }] }
    : { [fieldName]: { equals: id } }
  const where: Where = onlyUntrashed
    ? { and: [relationWhere, { deletedAt: { exists: false } }] }
    : relationWhere
  const stored = await req.payload.db.find<PreviewDocument>({
    ...query,
    joins: false,
    limit,
    pagination: false,
    select: { id: true, deletedAt: true },
    sort: 'id',
    where,
  })
  const latest = hasDraftsEnabled(collection)
    ? await req.payload.db.findVersions<PreviewDocument>({
        ...query,
        limit,
        pagination: false,
        select: { parent: true, version: { deletedAt: true } },
        sort: 'parent',
        where: {
          and: [appendVersionToQueryKey(where), { latest: { equals: true } }],
        },
      })
    : null
  const documents = mergeHierarchyDeletionCandidates({
    documents: [
      ...stored.docs,
      ...(latest?.docs.map(({ parent, version }) => ({
        id: parent,
        deletedAt: version?.deletedAt,
      })) ?? []),
    ],
  })

  return { documents }
}

// Exclude examined IDs from both stored and draft queries when fetching the next batch.
export async function* readPreviewCandidateBatches({
  getBatch,
  limit,
  scanLimit,
}: {
  getBatch: (args: { excludedIDs: (number | string)[]; limit: number }) => Promise<CandidateResult>
  limit: number
  scanLimit: number
}): AsyncGenerator<HierarchyDeletionCandidate> {
  const excludedIDs = new Set<number | string>()
  while (excludedIDs.size < scanLimit) {
    const batchLimit = Math.min(limit, scanLimit - excludedIDs.size)
    const { documents } = await getBatch({ excludedIDs: [...excludedIDs], limit: batchLimit })
    if (documents.size === 0) {
      return
    }
    for (const candidate of documents.values()) {
      excludedIDs.add(candidate.id)
      yield candidate
      if (excludedIDs.size >= scanLimit) {
        return
      }
    }
    if (documents.size < batchLimit) {
      return
    }
  }
}

// Include nested relationship filters, but keep filter values out of cycle detection.
function getFilterKeys(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.flatMap(getFilterKeys)
  }
  if (!isNestedRelationshipQuery(value)) {
    return []
  }
  return Object.entries(value).flatMap(([key, nested]) => [key, ...getFilterKeys(nested)])
}

// Only collapse identical siblings. The original paths are still validated below.
function removeDuplicateAliasPredicates({
  collection,
  payload,
  where,
}: {
  collection: SanitizedCollectionConfig
  payload: PayloadRequest['payload']
  where: Where
}) {
  const entries = Object.entries(where)
  for (const [key, predicate] of entries) {
    if (Array.isArray(predicate)) {
      if (['and', 'or'].includes(key.toLowerCase())) {
        for (const clause of predicate) {
          removeDuplicateAliasPredicates({ collection, payload, where: clause })
        }
      }
      continue
    }
    if (entries.length < 2) {
      continue
    }
    // Resolve the path in isolation so sanitization cannot overwrite a sibling predicate.
    const path: Where = { [key]: {} }
    sanitizeWhereQuery({ fields: collection.flattenedFields, payload, where: path })
    const [target] = Object.keys(path)
    if (
      target &&
      target !== key &&
      Object.hasOwn(where, target) &&
      isDeepStrictEqual(predicate, where[target])
    ) {
      delete where[key]
    }
  }
}

const MAX_ALIAS_DEPTH = 32

// Resolve one alias layer at a time. Discard intermediate validation rewrites
// so related collection policies never become caller-supplied filters.
async function authorizePreviewFilters({
  collection,
  req,
  where,
}: {
  collection: SanitizedCollectionConfig
  req: PayloadRequest
  where: Where
}): Promise<Where> {
  const seen = new Set<string>()
  let current = where
  let keys = getFilterKeys(current)
  while (seen.size < MAX_ALIAS_DEPTH) {
    const key = JSON.stringify(keys)
    if (seen.has(key)) {
      break
    }
    seen.add(key)
    const expanded = cloneWhere(current)
    removeDuplicateAliasPredicates({ collection, payload: req.payload, where: expanded })
    const uniqueKeys = getFilterKeys(expanded)
    sanitizeWhereQuery({
      fields: collection.flattenedFields,
      payload: req.payload,
      where: expanded,
    })
    await validateQueryPaths({
      collectionConfig: collection,
      overrideAccess: false,
      req,
      where: current,
    })
    const expandedKeys = getFilterKeys(expanded)
    // A self-reference or colliding alias can erase a constraint during expansion.
    if (expandedKeys.length !== uniqueKeys.length) {
      break
    }
    if (
      expandedKeys.length === keys.length &&
      expandedKeys.every((path, index) => path === keys[index])
    ) {
      return current
    }
    keys = expandedKeys
    current = expanded
  }
  throw new QueryError([{ path: keys.join('.') }])
}

export async function getPreviewRootWhere({
  bulk,
  collection,
  explicitIDs,
  req,
  search,
  trashData,
  viewType,
  where,
}: {
  bulk: boolean
  collection: SanitizedCollectionConfig
  explicitIDs: boolean
  req: PayloadRequest
  search?: string
  trashData?: { deletedAt: string }
  viewType?: 'trash'
  where: Where
}) {
  const userWhere = mergeListSearchAndWhere({
    collectionConfig: collection,
    search: search ?? '',
    where: cloneWhere(where),
  })
  let rootWhere = await authorizePreviewFilters({ collection, req, where: userWhere })
  // ID-only selections can use the authorized draft label. Search and list
  // filters must also be readable on the representation the mutation selects.
  const byID = explicitIDs && !search && !bulk
  const draftLabelOnly = explicitIDs && !search && !trashData && hasDraftsEnabled(collection)
  if (!byID) {
    const readAccess = await executeAccess({ slug: collection.slug, req }, collection.access.read)
    if (!draftLabelOnly) {
      rootWhere = combineQueries(rootWhere, readAccess)
    }
  }
  if (bulk) {
    rootWhere = appendNonTrashedFilter({
      enableTrash: collection.trash,
      trash: viewType === 'trash',
      where: rootWhere,
    })
    const deleteAccess = await executeAccess(
      { slug: collection.slug, data: trashData, req },
      collection.access.delete,
    )
    const updateAccess = trashData
      ? await executeAccess(
          { slug: collection.slug, data: trashData, req },
          collection.access.update,
        )
      : true
    rootWhere = combineQueries(combineQueries(rootWhere, deleteAccess), updateAccess)
  }
  sanitizeWhereQuery({
    fields: collection.flattenedFields,
    payload: req.payload,
    where: rootWhere,
  })
  return { byID, rootWhere }
}

export async function findPreviewRoots({
  byID,
  collection,
  deletionMode,
  limit,
  req,
  where,
}: {
  byID: boolean
  collection: SanitizedCollectionConfig
  deletionMode: 'delete' | 'trash'
  limit: number
  req: PayloadRequest
  where: Where
}): Promise<CandidateResult> {
  // Root eligibility follows the mutation; row labels still read the latest draft.
  const query = {
    collection: collection.slug,
    joins: false as const,
    limit,
    locale: req.locale!,
    pagination: false,
    req,
    select: { id: true, deletedAt: true } as const,
    sort: 'id',
    where,
  }
  const useDrafts = deletionMode === 'trash' && hasDraftsEnabled(collection)
  let roots = useDrafts
    ? await req.payload.db.queryDrafts<PreviewDocument>({
        ...query,
        select: getQueryDraftsSelect({ select: query.select }),
        sort: getQueryDraftsSort({ collectionConfig: collection, sort: query.sort }),
        where: appendVersionToQueryKey(where),
      })
    : await req.payload.db.find<PreviewDocument>(query)
  // Bulk updates select only versions. A by-ID update can load an unversioned row.
  if (byID && useDrafts && !roots.docs.length) {
    roots = await req.payload.db.find<PreviewDocument>(query)
  }
  const documents = mergeHierarchyDeletionCandidates({ documents: roots.docs })
  return { documents }
}

export async function hasPreviewRootAccess({
  id,
  collection,
  deletionMode,
  req,
  where,
}: {
  collection: SanitizedCollectionConfig
  deletionMode: 'delete' | 'trash'
  id: number | string
  req: PayloadRequest
  where: Where
}): Promise<boolean> {
  if (deletionMode === 'trash' && hasDraftsEnabled(collection)) {
    const versions = await req.payload.db.findVersions({
      collection: collection.slug,
      limit: 1,
      locale: req.locale!,
      pagination: false,
      req,
      select: { parent: true },
      sort: '-updatedAt',
      where: combineQueries(appendVersionToQueryKey(where), {
        and: [{ parent: { equals: id } }, { latest: { equals: true } }],
      }),
    })
    if (versions.docs.length) {
      return true
    }
  }
  // Match updateByID's stored fallback when no latest version satisfies the access predicates.
  return Boolean(
    await req.payload.db.findOne({
      collection: collection.slug,
      joins: false,
      locale: req.locale!,
      req,
      select: { id: true },
      where,
    }),
  )
}
