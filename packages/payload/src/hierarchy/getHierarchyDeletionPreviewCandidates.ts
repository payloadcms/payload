import type { SanitizedCollectionConfig, TypeWithID } from '../collections/config/types.js'
import type { JsonObject, PayloadRequest, Where } from '../types/index.js'
import type { HierarchyDeletionCandidate } from './mergeHierarchyDeletionCandidates.js'

import { executeAccess } from '../auth/executeAccess.js'
import { combineQueries } from '../database/combineQueries.js'
import { sanitizeWhereQuery } from '../database/sanitizeWhereQuery.js'
import { appendNonTrashedFilter } from '../utilities/appendNonTrashedFilter.js'
import { hasDraftsEnabled } from '../utilities/getVersionsConfig.js'
import { isolateObjectProperty } from '../utilities/isolateObjectProperty.js'
import { appendVersionToQueryKey } from '../versions/drafts/appendVersionToQueryKey.js'
import { getQueryDraftsSelect } from '../versions/drafts/getQueryDraftsSelect.js'
import { getQueryDraftsSort } from '../versions/drafts/getQueryDraftsSort.js'
import { mergeHierarchyDeletionCandidates } from './mergeHierarchyDeletionCandidates.js'

type PreviewDocument = { deletedAt?: string } & JsonObject & TypeWithID
export type CandidateResult = { documents: Map<string, HierarchyDeletionCandidate> }

export async function findPreviewChildren({
  collection,
  limit,
  page,
  req,
  where,
}: {
  collection: SanitizedCollectionConfig
  limit: number
  page: number
  req: PayloadRequest
  where: Where
}): Promise<CandidateResult> {
  const findArgs = {
    collection: collection.slug,
    depth: 0,
    limit,
    overrideAccess: true,
    page,
    pagination: true,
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
  fieldName,
  limit,
  onlyUntrashed,
  page,
  req,
}: {
  collection: SanitizedCollectionConfig
  fieldName: string
  id: number | string
  limit: number
  onlyUntrashed: boolean
  page: number
  req: PayloadRequest
}): Promise<CandidateResult> {
  const allLocalesReq = isolateObjectProperty(req, 'locale')
  allLocalesReq.locale = 'all'
  const query = { collection: collection.slug, locale: 'all' as const, req: allLocalesReq }
  const relationWhere: Where = { [fieldName]: { equals: id } }
  const where: Where = onlyUntrashed
    ? { and: [relationWhere, { deletedAt: { exists: false } }] }
    : relationWhere
  const stored = await req.payload.db.find<PreviewDocument>({
    ...query,
    joins: false,
    limit,
    page,
    pagination: true,
    select: { id: true, deletedAt: true },
    sort: 'id',
    where,
  })
  const latest = hasDraftsEnabled(collection)
    ? await req.payload.db.findVersions<PreviewDocument>({
        ...query,
        limit,
        page,
        pagination: true,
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

// Page each sorted source independently. A document can appear on different
// stored and draft pages, so traversal merges repeated visits by document key.
export async function* readPreviewCandidateBatches({
  getBatch,
  limit,
}: {
  getBatch: (args: { limit: number; page: number }) => Promise<CandidateResult>
  limit: number
}): AsyncGenerator<HierarchyDeletionCandidate> {
  for (let page = 1; ; page++) {
    const { documents } = await getBatch({ limit, page })
    yield* documents.values()
    if (documents.size < limit) {
      return
    }
  }
}

export async function getPreviewRootWhere({
  bulk,
  collection,
  ids,
  req,
  trashData,
  viewType,
}: {
  bulk: boolean
  collection: SanitizedCollectionConfig
  ids: (number | string)[]
  req: PayloadRequest
  trashData?: { deletedAt: string }
  viewType?: 'trash'
}) {
  const selected: Where = { id: { in: ids } }
  let rootWhere: Where =
    viewType === 'trash' ? { and: [selected, { deletedAt: { exists: true } }] } : selected
  // Permanent deletion selects stored IDs. Authorize the display version separately.
  const draftLabelOnly = !trashData && hasDraftsEnabled(collection)
  if (bulk) {
    const readAccess = await executeAccess({ slug: collection.slug, req }, collection.access.read)
    if (!draftLabelOnly) {
      rootWhere = combineQueries(rootWhere, readAccess)
    }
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
  return rootWhere
}

export async function findPreviewRoots({
  byID,
  collection,
  deletionMode,
  limit,
  page,
  req,
  where,
}: {
  byID: boolean
  collection: SanitizedCollectionConfig
  deletionMode: 'delete' | 'trash'
  limit: number
  page: number
  req: PayloadRequest
  where: Where
}): Promise<CandidateResult> {
  // Root eligibility follows the mutation; row labels still read the latest draft.
  const query = {
    collection: collection.slug,
    joins: false as const,
    limit,
    locale: req.locale!,
    page,
    pagination: true,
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
