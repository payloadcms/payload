import { isDeepStrictEqual } from 'node:util'

import type { SanitizedCollectionConfig } from '../collections/config/types.js'
import type { CollectionSlug } from '../index.js'
import type { Payload, PayloadRequest, Where } from '../types/index.js'

import { APIError, Forbidden } from '../errors/index.js'
import { batchProcessing } from '../utilities/batchProcessing.js'
import { extractRelationshipID } from '../utilities/extractRelationshipID.js'
import { projectDataByLocale } from '../utilities/flattenDataByLocale.js'
import { hasLocalizeStatusEnabled } from '../utilities/getVersionsConfig.js'
import { getCollectionMergeLocales } from './getLocalizedMergeLocales.js'
import { isolateBranchState } from './resolveBranch.js'
import { assertScopeOwner, getBranchScopeID } from './scope.js'
import { stripBranchMergeData } from './stripBranchMergeData.js'
import { branchDocIDField, branchField, MAIN_BRANCH } from './types.js'

const effectiveOperationReadBatchSize = 400

/**
 * What a change will actually do to `main` when merged, which is not always what
 * it did on the branch. Editing a published document on a branch is a `publish`
 * against main and needs publish permission; saving a draft on that same
 * document is an ordinary `update` that must leave main's published row alone.
 */
export type EffectiveOperation = 'create' | 'delete' | 'publish' | 'update'

/** One write against main for the selected source state or its Trash transition. */
export type EffectiveWrite = {
  /** The document state to write. */
  data: Record<string, unknown>
  /** Whether the write is a draft save rather than a publish. */
  draft: boolean
  /** Locales for the target writes, shared by access checks, validation, and execution. */
  locales?: string[]
  operation: EffectiveOperation
  /**
   * A row-level Trash transition that accompanies versioned content.
   *
   * `apply` updates main. `access` only adds the required permission check
   * because a later published write already carries the same `deletedAt` state.
   */
  trashState?: 'access' | 'apply'
}

export type ResolvedChange = {
  change: { id: number | string } & Record<string, unknown>
  collectionSlug: string
  docID: number | string
  shadow: null | Record<string, unknown>
  /** The latest source-state write and any separate Trash transition. */
  writes: EffectiveWrite[]
}

/**
 * Resolves what each pending change will do to main.
 *
 * The shadow row alone cannot answer this. A fork copies main's row wholesale, so
 * a document forked from a published main row carries `_status: 'published'` even
 * when every edit made on the branch was a draft save — and draft saves never
 * touch the main row (§7), so the row still holds main's own pre-fork values.
 * Reading only the row therefore reports a `publish` of values main already has:
 * a merge that claims success and changes nothing.
 *
 * The branch's newest *version* is the missing half. `baseUpdatedAt`, recorded on
 * the registry row at fork time, separates the two cases the row cannot: the
 * shadow row's `updatedAt` still matching it means the branch never published,
 * because only a publish rewrites that row.
 */
export const resolveEffectiveOperations = async ({
  branch,
  changes,
  payload,
  req,
}: {
  branch: string
  changes: Record<string, unknown>[]
  payload: Payload
  req: PayloadRequest
}): Promise<ResolvedChange[]> => {
  const scope = payload.config?.branching?.scope
  const owner = scope && changes.length ? await getBranchScopeID({ branch, req }) : undefined
  const shadowsByChange = await readChangeShadows({ branch, changes, owner, payload, req })
  const resolved: ResolvedChange[] = []

  for (const change of changes) {
    const collectionSlug = change.collectionSlug as CollectionSlug
    const docID = getBranchChangeDocumentID({ change, collectionSlug })
    const shadow = shadowsByChange.get(changeKey({ collectionSlug, docID })) ?? null

    if (!shadow) {
      throw new APIError(
        `The ${collectionSlug} branch row for document ${String(docID)} is missing.`,
        409,
      )
    }

    const writes = await resolveWrites({
      branch,
      change,
      collectionSlug,
      docID,
      payload,
      req,
      shadow,
    })
    if (scope && owner !== undefined) {
      assertScopeOwner({ data: shadow, fieldName: scope.field.name, owner, req })
      for (const write of writes) {
        if (write.operation !== 'delete') {
          assertScopeOwner({ data: write.data, fieldName: scope.field.name, owner, req })
        }
      }
    }

    const collection = payload.collections[collectionSlug]!.config
    for (const write of writes) {
      if (collection.hasLocalizedFields && !write.trashState && !write.locales) {
        write.locales = await getCollectionMergeLocales({
          collection,
          docID,
          req,
          write,
        })
      }
    }

    resolved.push({
      change: change as ResolvedChange['change'],
      collectionSlug,
      docID,
      shadow,
      writes,
    })
  }

  return resolved
}

const changeKey = ({
  collectionSlug,
  docID,
}: {
  collectionSlug: string
  docID: number | string
}): string => `${collectionSlug}:${String(docID)}`

const readChangeShadows = async ({
  branch,
  changes,
  owner,
  payload,
  req,
}: {
  branch: string
  changes: Record<string, unknown>[]
  owner: number | string | undefined
  payload: Payload
  req: PayloadRequest
}): Promise<Map<string, Record<string, unknown>>> => {
  const changesByCollection = new Map<CollectionSlug, Record<string, unknown>[]>()
  const shadowsByChange = new Map<string, Record<string, unknown>>()

  for (const change of changes) {
    const collectionSlug = change.collectionSlug as CollectionSlug
    if (
      owner !== undefined &&
      !payload.config.branching.branchableCollections.has(collectionSlug)
    ) {
      throw new Forbidden(req.t)
    }
    const collectionChanges = changesByCollection.get(collectionSlug) ?? []

    collectionChanges.push(change)
    changesByCollection.set(collectionSlug, collectionChanges)
  }

  for (const [collectionSlug, collectionChanges] of changesByCollection) {
    await batchProcessing({
      batchSize: effectiveOperationReadBatchSize,
      input: collectionChanges,
      processBatch: async ({ batch }) => {
        const createdDocumentIDs = batch
          .filter(({ operation }) => operation === 'create')
          .map((change) => getBranchChangeDocumentID({ change, collectionSlug }))
        const existingDocumentIDs = batch
          .filter(({ operation }) => operation !== 'create')
          .map((change) => getBranchChangeDocumentID({ change, collectionSlug }))
        const identityQueries: Where[] = []

        if (createdDocumentIDs.length) {
          identityQueries.push({ id: { in: createdDocumentIDs } })
        }

        if (existingDocumentIDs.length) {
          identityQueries.push({ [branchDocIDField]: { in: existingDocumentIDs } })
        }

        // Recheck main at preview, after beforeMerge and again immediately before
        // each write. A user may still have access after a transfer.
        const scope = payload.config?.branching?.scope
        if (scope && owner !== undefined && existingDocumentIDs.length) {
          const targets = await payload.db.count({
            branch: false,
            collection: collectionSlug,
            req,
            where: {
              and: [
                { [branchField]: { equals: MAIN_BRANCH } },
                { id: { in: existingDocumentIDs } },
                { [scope.field.name]: { equals: owner } },
              ],
            },
          })
          if (targets.totalDocs !== existingDocumentIDs.length) {
            throw new Forbidden(req.t)
          }
        }

        const identityQuery: Where =
          identityQueries.length === 1 ? identityQueries[0]! : { or: identityQueries }
        const { docs } = await payload.db.find({
          branch: false,
          collection: collectionSlug,
          limit: batch.length,
          pagination: false,
          req,
          where: {
            and: [{ [branchField]: { equals: branch } }, identityQuery],
          },
        })

        for (const shadow of docs as Record<string, unknown>[]) {
          const docID = extractRelationshipID({
            relationship: shadow[branchDocIDField] ?? shadow.id,
          })

          if (docID === undefined) {
            continue
          }

          shadowsByChange.set(changeKey({ collectionSlug, docID }), shadow)
        }
      },
    })
  }

  return shadowsByChange
}

const getBranchChangeDocumentID = ({
  change,
  collectionSlug,
}: {
  change: Record<string, unknown>
  collectionSlug: string
}): number | string => {
  const docID = extractRelationshipID({ relationship: change.doc })

  if (docID === undefined) {
    throw new APIError(`The ${collectionSlug} branch change has no document ID.`, 409)
  }

  return docID
}

const resolveWrites = async ({
  branch,
  change,
  collectionSlug,
  docID,
  payload,
  req,
  shadow,
}: {
  branch: string
  change: Record<string, unknown>
  collectionSlug: string
  docID: number | string
  payload: Payload
  req: PayloadRequest
  shadow: null | Record<string, unknown>
}): Promise<EffectiveWrite[]> => {
  if (change.operation === 'delete') {
    return [{ data: {}, draft: false, operation: 'delete' }]
  }

  if (!shadow) {
    return []
  }

  const collectionConfig = payload.collections[collectionSlug]!.config
  const hasDrafts = Boolean(collectionConfig.versions?.drafts)

  // Without drafts there is no publish to distinguish: every row is live, so the
  // row itself is the whole change and ordinary update permission covers it.
  if (!hasDrafts) {
    return [
      ...getTrashAccessWrites({ collectionSlug, payload, shadow }),
      {
        data: shadow,
        draft: false,
        operation: change.operation === 'create' ? 'create' : 'update',
      },
    ]
  }

  const rowIsPublished = isPublished(shadow._status)
  const latestDraft = await findLatestDraft({ collectionSlug, payload, req, shadow })

  if (change.operation === 'create') {
    // Only the latest source state is applied. If a branch published and then
    // drafted, the draft creates an unpublished target without replaying the
    // earlier publication first.
    return [
      ...getTrashAccessWrites({ collectionSlug, payload, shadow }),
      {
        data: latestDraft ?? shadow,
        draft: Boolean(latestDraft) || !rowIsPublished,
        operation: 'create',
      },
    ]
  }

  // Forked. Only a publish rewrites the shadow row, so a row still carrying the
  // `updatedAt` it was forked with means nothing was published on this branch —
  // whatever the branch changed lives entirely in its draft chain, and main's
  // published row must survive the merge untouched.
  //
  // The timestamp is a fast path, not the answer. A fork and the publish that follows it
  // can land in the same millisecond, and then the two are equal for a branch that really
  // did publish — which made the merge apply *nothing at all* while still reporting the
  // change as merged, and consume it. So an equal timestamp falls through to the question
  // it was standing in for: did this branch publish a version of its own?
  const publishedOnBranch =
    rowIsPublished &&
    (!matchesForkPoint({ baseUpdatedAt: change.baseUpdatedAt, shadow }) ||
      (await hasBranchPublishedVersion({ branch, collectionSlug, payload, req, shadow })))
  const trashStateWrite = await resolveTrashStateWrite({
    collectionSlug,
    docID,
    payload,
    req,
    shadow,
  })

  let writes: EffectiveWrite[] = []
  if (latestDraft && publishedOnBranch && hasLocalizeStatusEnabled(collectionConfig)) {
    writes = await resolveLocalizedWrites({
      collection: collectionConfig,
      docID,
      latestDraft,
      req,
      shadow,
    })
  } else if (latestDraft) {
    writes.push({ data: latestDraft, draft: true, operation: 'update' })
  } else if (publishedOnBranch) {
    writes.push({ data: shadow, draft: false, operation: 'publish' })
  }

  if (trashStateWrite) {
    const hasRowWrite = writes.some(({ operation }) => operation === 'publish')
    writes.unshift({ ...trashStateWrite, trashState: hasRowWrite ? 'access' : 'apply' })
  } else {
    writes.unshift(...getTrashAccessWrites({ collectionSlug, payload, shadow }))
  }

  return writes
}

// A normal save can leave a translation with draft status on the row. Only a
// translation that differs from that row needs a version-only write.
async function resolveLocalizedWrites({
  collection,
  docID,
  latestDraft,
  req,
  shadow,
}: {
  collection: SanitizedCollectionConfig
  docID: number | string
  latestDraft: EffectiveWrite['data']
  req: PayloadRequest
  shadow: Record<string, unknown>
}): Promise<EffectiveWrite[]> {
  const rowWrite: EffectiveWrite = { data: shadow, draft: false, operation: 'publish' }
  const locales = await getCollectionMergeLocales({
    collection,
    docID,
    latestDraft,
    req,
    write: rowWrite,
  })
  const published: string[] = []
  const saved: string[] = []
  const drafts: string[] = []
  const { fields } = collection
  const row = stripBranchMergeData({ data: shadow, fields })
  const version = stripBranchMergeData({ data: latestDraft, fields })

  for (const locale of locales ?? []) {
    if (!isDraft({ locale, status: latestDraft._status })) {
      published.push(locale)
      continue
    }

    const localeReq = isolateBranchState({ req })
    localeReq.locale = locale
    const args = {
      configBlockReferences: req.payload.config.blocks,
      fields,
      locale,
      req: localeReq,
    }
    if (
      isDeepStrictEqual(
        projectDataByLocale({ ...args, docWithLocales: row }),
        projectDataByLocale({ ...args, docWithLocales: version }),
      )
    ) {
      saved.push(locale)
    } else {
      drafts.push(locale)
    }
  }

  // Keep the publication order, then append version-only drafts to the same version.
  const writes: EffectiveWrite[] = []
  if (published.length || saved.length) {
    writes.push({ ...rowWrite, locales: [...published, ...saved] })
  }
  if (drafts.length) {
    writes.push({ data: latestDraft, draft: true, locales: drafts, operation: 'update' })
  }
  return writes
}

const getTrashAccessWrites = ({
  collectionSlug,
  payload,
  shadow,
}: {
  collectionSlug: string
  payload: Payload
  shadow: Record<string, unknown>
}): EffectiveWrite[] => {
  if (!payload.collections[collectionSlug]?.config.trash || shadow.deletedAt == null) {
    return []
  }

  return [
    {
      data: shadow,
      draft: false,
      operation: 'delete',
      trashState: 'access',
    },
  ]
}

const resolveTrashStateWrite = async ({
  collectionSlug,
  docID,
  payload,
  req,
  shadow,
}: {
  collectionSlug: string
  docID: number | string
  payload: Payload
  req: PayloadRequest
  shadow: Record<string, unknown>
}): Promise<EffectiveWrite | null> => {
  if (!payload.collections[collectionSlug]?.config.trash) {
    return null
  }

  const main = (await payload.db.findOne({
    branch: false,
    collection: collectionSlug,
    req,
    where: {
      and: [{ [branchField]: { equals: MAIN_BRANCH } }, { id: { equals: docID } }],
    },
  })) as null | Record<string, unknown>

  if (!main || toTrashState(main.deletedAt) === toTrashState(shadow.deletedAt)) {
    return null
  }

  return {
    data: shadow,
    draft: false,
    operation: shadow.deletedAt == null ? 'update' : 'delete',
  }
}

const toTrashState = (value: unknown): null | number | string => {
  if (value == null) {
    return null
  }

  if (value instanceof Date) {
    return value.getTime()
  }

  if (typeof value !== 'number' && typeof value !== 'string') {
    return null
  }

  const time = new Date(value).getTime()

  return Number.isNaN(time) ? value : time
}

/**
 * Whether a row is published, whether or not its status is localized.
 *
 * With localization enabled, `_status` is stored per locale, so a raw row carries an
 * object rather than a string. Read as a scalar it is never `'published'` — which made
 * every publish on a branch look like a fork nobody had touched, so merging a localized
 * document applied **nothing** to main while consuming the change and reporting success.
 *
 * Published in any locale counts. The per-locale writes that follow carry each locale's own
 * status, so this only decides whether a publish is part of the merge at all.
 */
const isPublished = (status: unknown): boolean => {
  if (typeof status === 'object' && status !== null) {
    return Object.values(status as Record<string, unknown>).includes('published')
  }

  return status === 'published'
}

/**
 * Whether this branch published a version of its own for the document.
 *
 * A fork copies the row, not its version chain, so a branch that has only forked owns no
 * versions at all. One carrying a published version of its own has published on the
 * branch, whatever the row's timestamp says.
 */
const hasBranchPublishedVersion = async ({
  branch,
  collectionSlug,
  payload,
  req,
  shadow,
}: {
  branch: string
  collectionSlug: string
  payload: Payload
  req: PayloadRequest
  shadow: Record<string, unknown>
}): Promise<boolean> => {
  if (!payload.collections[collectionSlug]?.config.versions) {
    return false
  }

  const locales = payload.config.localization
    ? payload.config.localization.localeCodes
    : [undefined]

  for (const locale of locales) {
    const { docs } = await payload.db.findVersions({
      branch: false,
      collection: collectionSlug,
      limit: 1,
      locale,
      pagination: false,
      req,
      where: {
        and: [
          { parent: { equals: shadow.id } },
          { [branchField]: { equals: branch } },
          { 'version._status': { equals: 'published' } },
        ],
      },
    })

    if (docs.length > 0) {
      return true
    }
  }

  return false
}

/** Return the latest version if at least one locale has draft status. */
const findLatestDraft = async ({
  collectionSlug,
  payload,
  req,
  shadow,
}: {
  collectionSlug: string
  payload: Payload
  req: PayloadRequest
  shadow: Record<string, unknown>
}): Promise<EffectiveWrite['data'] | null> => {
  const collectionConfig = payload.collections[collectionSlug]!.config
  const localization = payload.config.localization
  const hasLocalizedFields = collectionConfig.hasLocalizedFields
  const locale = localization
    ? hasLocalizedFields
      ? 'all'
      : req.locale && req.locale !== 'all'
        ? req.locale
        : localization.defaultLocale
    : undefined
  const { docs } = await payload.db.findVersions<EffectiveWrite['data']>({
    branch: false,
    collection: collectionSlug,
    limit: 1,
    locale,
    pagination: false,
    req,
    sort: '-updatedAt',
    where: { and: [{ latest: { equals: true } }, { parent: { equals: shadow.id } }] },
  })

  const version = docs[0]?.version

  if (!version || !isDraft({ locale, status: version._status })) {
    return null
  }

  return version
}

const isDraft = ({ locale, status }: { locale?: string; status: unknown }): boolean => {
  if (typeof status === 'object' && status !== null) {
    if (locale && locale !== 'all') {
      return (status as Record<string, unknown>)[locale] === 'draft'
    }

    return Object.values(status as Record<string, unknown>).includes('draft')
  }

  return status === 'draft'
}

/**
 * Whether the shadow row is still exactly as forked.
 *
 * `baseUpdatedAt` is stored as a date and may come back as a `Date` or a string
 * depending on the adapter, so both sides are normalised before comparing.
 */
const matchesForkPoint = ({
  baseUpdatedAt,
  shadow,
}: {
  baseUpdatedAt: unknown
  shadow: Record<string, unknown>
}): boolean => {
  if (!baseUpdatedAt || !shadow.updatedAt) {
    return false
  }

  return toTime(baseUpdatedAt) === toTime(shadow.updatedAt)
}

const toTime = (value: unknown): null | number => {
  const time = new Date(value as string).getTime()

  return Number.isNaN(time) ? null : time
}

/** The distinct operations a change needs permission for. */
export const operationsForChange = (resolved: ResolvedChange): EffectiveOperation[] => [
  ...new Set(resolved.writes.map((write) => write.operation)),
]
