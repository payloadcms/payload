import type { CollectionConfig } from '../collections/config/types.js'
import type { Config } from '../config/types.js'
import type { CollectionAfterChangeHook, CollectionBeforeDeleteHook, Where } from '../index.js'
import type { SanitizedBranchingConfig } from './types.js'

import { defaultAccess } from '../auth/defaultAccess.js'
import { APIError } from '../errors/index.js'
import { text } from '../fields/validations.js'
import { wrapInternalEndpoints } from '../utilities/wrapInternalEndpoints.js'
import { assertBranchCreatedDocumentsUnreferenced } from './assertBranchCreatedDocumentsUnreferenced.js'
import { combineBranchAccess } from './combineBranchAccess.js'
import { discardBranchChangesBeforeBranchDeletion } from './discard.js'
import { discardBranchHandler } from './endpoints/discard.js'
import { mergeBranchHandler } from './endpoints/merge.js'
import { loadBranchRow, setBranchRow } from './resolveBranch.js'
import { branchTenantAccess, branchTenantField } from './tenant.js'
import {
  branchChangesCollectionSlug,
  branchesCollectionSlug,
  branchMergesCollectionSlug,
  branchOperations,
  MAIN_BRANCH,
  mergeApplicationOutcomes,
  mergeCleanupOutcomes,
  mergeRecoveryOutcomes,
} from './types.js'

const getBranchAccess = ({
  branching,
}: {
  branching: SanitizedBranchingConfig
}): CollectionConfig['access'] => {
  const read = branching.access?.readBranch ?? defaultAccess
  const readAccess = branching.tenant
    ? combineBranchAccess({ readAccess: read, writeAccess: branchTenantAccess })
    : read
  return {
    create: branching.access?.createBranch ?? defaultAccess,
    delete: combineBranchAccess({
      readAccess,
      writeAccess: branching.access?.deleteBranch ?? defaultAccess,
    }),
    read: readAccess,
    update: combineBranchAccess({
      readAccess,
      writeAccess: branching.access?.updateBranch ?? defaultAccess,
    }),
  }
}

export const getBranchesCollection = (branching: SanitizedBranchingConfig): CollectionConfig => ({
  slug: branchesCollectionSlug,
  access: getBranchAccess({ branching }),
  admin: {
    defaultColumns: ['name', 'status', 'updatedAt'],
    // Reached only through the branch switcher in the app header, never from the
    // nav or the dashboard: branches are a scope control, not a content type.
    hidden: true,
    useAsTitle: 'name',
  },
  labels: {
    plural: ({ t }) => t('branching:branches'),
    singular: ({ t }) => t('branching:branch'),
  },
  // Deleting a branch drops its shadow rows, and dropping a branch-created
  // document cascade-deletes every inbound `_rels` row pointing at it — from
  // main documents too. That is not something to offer behind a multi-select.
  disableBulkDelete: true,
  fields: [
    ...(branching.tenant ? [branchTenantField({ tenant: branching.tenant })] : []),
    {
      name: 'name',
      type: 'text',
      access: { update: () => false },
      hooks: {
        // Branch state stores the name, so changing it would orphan shadow rows.
        beforeChange: [
          ({ operation, originalDoc, value }) =>
            operation === 'create' ? value : ((originalDoc as { name?: string })?.name ?? value),
        ],
      },
      index: true,
      label: ({ t }) => t('branching:branchName'),
      required: true,
      unique: true,
      validate: (value: Parameters<typeof text>[0], options: Parameters<typeof text>[1]) =>
        value === MAIN_BRANCH
          ? `"${MAIN_BRANCH}" is a reserved branch name.`
          : text(value, options),
    },
    {
      name: 'description',
      type: 'text',
      label: ({ t }) => t('branching:branchDescription'),
    },
    {
      name: 'status',
      type: 'select',
      access: { create: () => false, update: () => false },
      admin: {
        // Rendered as a status pill rather than a raw lowercase value: a branch's
        // status answers the same question a document's draft/published status
        // does, and the list view already has a visual language for that.
        components: { Cell: '@payloadcms/ui#BranchStatusCell' },
        readOnly: true,
      },
      defaultValue: 'open',
      index: true,
      options: [
        { label: ({ t }) => t('general:open'), value: 'open' },
        { label: ({ t }) => t('branching:branchMerging'), value: 'merging' },
        { label: ({ t }) => t('branching:merged'), value: 'merged' },
        { label: ({ t }) => t('general:closed'), value: 'closed' },
      ],
    },
    {
      name: 'mergedAt',
      type: 'date',
      access: { create: () => false, update: () => false },
      admin: { readOnly: true },
    },
    {
      // `"running"` while a scheduled merge is running, null otherwise.
      //
      // Lives here rather than on the job because it describes the branch, and
      // because whoever wants it is looking at the branch. An interactive merge streams
      // its progress to the client that asked for it, so this exists only for the
      // scheduled case, where nobody is holding a connection. The task writes the marker
      // before the merge transaction starts so it remains visible without modifying this
      // branch row concurrently with that transaction.
      name: 'mergeProgress',
      type: 'text',
      access: { create: () => false, update: () => false },
      admin: { hidden: true, readOnly: true },
    },
  ],
  hooks: {
    beforeDelete: [deleteBranchStateBeforeDelete],
  },
  // Wrapped so the POST body is parsed onto `req.data`, as with every other
  // built-in endpoint.
  endpoints: wrapInternalEndpoints([
    {
      handler: mergeBranchHandler,
      method: 'post',
      path: '/:id/merge',
    },
    {
      handler: discardBranchHandler,
      method: 'post',
      path: '/:id/discard',
    },
  ]),
  // `name` is immutable after creation: `_branch` stores the name rather than
  // a foreign key, so renaming it would orphan every shadow row.
  lockDocuments: false,
  // Payload 4 enables versions by default, and a branch record is bookkeeping —
  // a name, a description, a status. Its history is noise, and leaving the default
  // in place costs every install an extra table. Matches every other core
  // collection.
  versions: false,
})

export const getBranchChangesCollection = (config: Config): CollectionConfig => {
  const branching = config.branching as SanitizedBranchingConfig

  const branchable = [...branching.branchableCollections]

  return {
    slug: branchChangesCollectionSlug,
    access: {
      create: () => false,
      delete: () => false,
      read: () => false,
      update: () => false,
    },
    admin: {
      hidden: true,
    },
    fields: [
      {
        name: 'branch',
        type: 'text',
        index: true,
        required: true,
      },
      {
        name: 'entityType',
        type: 'select',
        defaultValue: 'collection',
        options: ['collection', 'global'],
      },
      {
        name: 'collectionSlug',
        type: 'text',
        index: true,
      },
      {
        name: 'documentID',
        type: 'text',
        admin: { hidden: true },
      },
      {
        name: 'globalSlug',
        type: 'text',
        index: true,
      },
      // Polymorphic so it spans collections with different ID types —
      // auto-increment integers, custom text IDs, ObjectIDs — without a
      // coercion step that would fail open by silently matching nothing.
      ...(branchable.length
        ? ([
            {
              name: 'doc',
              type: 'relationship',
              index: true,
              maxDepth: 0,
              relationTo: branchable,
            },
          ] as CollectionConfig['fields'])
        : []),
      {
        name: 'operation',
        type: 'select',
        options: [...branchOperations],
        required: true,
      },
      {
        name: 'baseUpdatedAt',
        type: 'date',
      },
      {
        name: 'baseVersionID',
        type: 'text',
      },
      {
        name: 'baseVersionUpdatedAt',
        type: 'date',
      },
    ],
    hooks: {
      // A branch marked `merged` had nothing pending. Recording a new change means
      // it does again, so the label goes back to what is true. Without this, work
      // resumed on a merged branch would be invisible: `merged` branches are
      // filtered out of the switcher, so the branch would hold pending changes
      // nobody could navigate to.
      afterChange: [reopenBranchOnChange],
    },
    indexes: [
      { fields: ['branch', 'collectionSlug'], unique: false },
      {
        fields: ['branch', 'collectionSlug', 'documentID'],
        requireExists: ['collectionSlug', 'documentID'],
        unique: true,
      },
      {
        fields: ['branch', 'globalSlug'],
        requireExists: ['globalSlug'],
        unique: true,
      },
    ],
    lockDocuments: false,
    // Registry rows are derived state; versioning them is meaningless.
    versions: false,
  }
}

/**
 * The merge ledger: what each merge event applied, and when.
 *
 * Append-only and read by nobody in the write path, which is the point — it costs
 * the read predicate nothing, unlike retaining consumed change rows and filtering
 * them out of the manifest query on every request.
 */
export const getBranchMergesCollection = (
  branching: SanitizedBranchingConfig,
): CollectionConfig => ({
  slug: branchMergesCollectionSlug,
  access: {
    create: () => false,
    delete: () => false,
    read: async ({ req }) => {
      if (req.user?.id === undefined || !req.user.collection) {
        return false
      }

      const identity: Where = {
        and: [
          { mergedByCollection: { equals: req.user.collection } },
          { mergedByID: { equals: String(req.user.id) } },
        ],
      }

      const legacyIdentity: Where = {
        and: [
          { mergedByCollection: { exists: false } },
          { mergedByID: { equals: String(req.user.id) } },
        ],
      }

      const actor =
        req.user.collection === req.payload.config.admin.user
          ? { or: [identity, legacyIdentity] }
          : identity
      if (!branching.tenant) {
        return actor
      }
      const { docs } = await req.payload.find({
        collection: branchesCollectionSlug,
        depth: 0,
        disableErrors: true,
        overrideAccess: false,
        pagination: false,
        req,
        select: { name: true },
        user: req.user,
      })
      return docs.length
        ? { and: [actor, { branchID: { in: docs.map(({ id }) => String(id)) } }] }
        : false
    },
    update: () => false,
  },
  admin: {
    hidden: true,
  },
  fields: [
    ...(branching.tenant
      ? [{ name: 'branchID', type: 'text' as const, index: true, required: true }]
      : []),
    {
      name: 'branch',
      type: 'text',
      index: true,
      required: true,
    },
    {
      name: 'mergedAt',
      type: 'date',
    },
    {
      name: 'startedAt',
      type: 'date',
    },
    {
      name: 'completedAt',
      type: 'date',
    },
    {
      name: 'targetBranch',
      type: 'text',
      defaultValue: MAIN_BRANCH,
    },
    {
      name: 'status',
      type: 'select',
      defaultValue: 'succeeded',
      options: ['inProgress', 'awaitingCommit', 'succeeded', 'failed', 'cleanupFailed'],
    },
    {
      name: 'error',
      type: 'text',
    },
    // Stored rather than related: the ledger has to keep reading correctly after
    // the user is deleted, renamed, or moved between auth collections.
    {
      name: 'mergedByCollection',
      type: 'text',
    },
    {
      name: 'mergedByID',
      type: 'text',
    },
    {
      name: 'mergedByLabel',
      type: 'text',
    },
    {
      // Snapshotted per change, for the same reason. A document merged under one
      // title and renamed afterwards was merged under the title it had.
      name: 'changes',
      type: 'array',
      fields: [
        { name: 'changeID', type: 'text' },
        { name: 'collectionSlug', type: 'text' },
        { name: 'docID', type: 'text' },
        { name: 'docTitle', type: 'text' },
        /** Set instead of `collectionSlug`/`docID` when the merged change was a global. */
        { name: 'globalSlug', type: 'text' },
        { name: 'operation', type: 'select', options: [...branchOperations] },
        {
          name: 'applicationOutcome',
          type: 'select',
          options: [...mergeApplicationOutcomes],
        },
        {
          name: 'recoveryOutcome',
          type: 'select',
          options: [...mergeRecoveryOutcomes],
        },
        {
          name: 'cleanupOutcome',
          type: 'select',
          options: [...mergeCleanupOutcomes],
        },
        { name: 'targetID', type: 'text' },
        { name: 'sourceID', type: 'text' },
        { name: 'sourceRevision', type: 'text' },
        { name: 'sourceUpdatedAt', type: 'date' },
        { name: 'sourceVersionIDs', type: 'json' },
        { name: 'beforeVersionID', type: 'text' },
        { name: 'afterVersionID', type: 'text' },
        { name: 'error', type: 'text' },
        { name: 'recoveryError', type: 'text' },
        { name: 'cleanupError', type: 'text' },
        // Kept only so merge events written before version-reference history can
        // still render. New events leave these fields empty.
        { name: 'before', type: 'json' },
        { name: 'after', type: 'json' },
      ],
    },
  ],
  indexes: [
    { fields: ['branch', 'mergedAt'], unique: false },
    { fields: ['mergedByCollection', 'mergedByID'], unique: false },
  ],
  lockDocuments: false,
  versions: false,
})

/** Returns a `merged` branch to `open` as soon as it has a pending change again. */
const reopenBranchOnChange: CollectionAfterChangeHook = async ({ doc, operation, req }) => {
  if (operation !== 'create') {
    return doc
  }

  const branch = (doc as { branch?: string }).branch

  if (!branch) {
    return doc
  }

  // The same row `assertBranchWritable` just read, rather than a query of its own: this
  // hook fires on every first touch of a document, and the answer is almost always "not
  // merged, nothing to do".
  const row = await loadBranchRow({ branch, req })

  if (row?.status === 'merged') {
    const reopened = await req.payload.update({
      id: row.id as number | string,
      collection: branchesCollectionSlug,
      data: { mergedAt: null, status: 'open' },
      overrideAccess: true,
      req,
    })

    setBranchRow({ branch, req, row: reopened as Record<string, unknown> })
  }

  return doc
}

const deleteBranchStateBeforeDelete: CollectionBeforeDeleteHook = async ({ id, req }) => {
  const branch = await req.payload.findByID({
    id,
    collection: branchesCollectionSlug,
    depth: 0,
    overrideAccess: true,
    req,
  })

  if (typeof branch.name !== 'string') {
    return
  }

  const branchCreatedChanges = await req.payload.find({
    collection: branchChangesCollectionSlug,
    depth: 0,
    overrideAccess: true,
    pagination: false,
    req,
    where: {
      and: [{ branch: { equals: branch.name } }, { operation: { equals: 'create' } }],
    },
  })
  const branchCreatedTargets = branchCreatedChanges.docs.flatMap((change) => {
    if (change.entityType !== 'collection' || typeof change.collectionSlug !== 'string') {
      return []
    }

    const docID = (change.doc as { value?: number | string } | undefined)?.value ?? change.doc

    return typeof docID === 'number' || typeof docID === 'string'
      ? [{ collectionSlug: change.collectionSlug, docID }]
      : []
  })

  await assertBranchCreatedDocumentsUnreferenced({
    ignoredOwnerBranch: branch.name,
    req,
    targets: branchCreatedTargets,
  })

  if (req.payload.collections['payload-jobs']) {
    const scheduledMergeConditions: Where[] = [
      { taskSlug: { equals: 'scheduleMerge' } },
      { 'input.branch': { equals: branch.name } },
    ]
    if (req.payload.config.branching.tenant) {
      scheduledMergeConditions.push({ 'input.branchID': { equals: String(id) } })
    }
    const now = new Date().toISOString()
    const activeScheduledMergeWhere: Where = {
      and: [
        ...scheduledMergeConditions,
        { completedAt: { exists: false } },
        { processingUntil: { greater_than: now } },
      ],
    }
    const assertNoActiveScheduledMerges = async (): Promise<void> => {
      const activeScheduledMerges = await req.payload.count({
        collection: 'payload-jobs',
        overrideAccess: true,
        req,
        where: activeScheduledMergeWhere,
      })

      if (activeScheduledMerges.totalDocs > 0) {
        throw new APIError('This branch cannot be deleted while a scheduled merge is running.', 409)
      }
    }

    // Check first so a rejected deletion leaves every queued job unchanged.
    await assertNoActiveScheduledMerges()

    await req.payload.delete({
      collection: 'payload-jobs',
      overrideAccess: true,
      req,
      where: {
        and: [
          ...scheduledMergeConditions,
          {
            or: [
              { completedAt: { exists: true } },
              { processingUntil: { exists: false } },
              { processingUntil: { less_than_equal: now } },
            ],
          },
        ],
      },
    })

    // A worker can acquire or queue work while inactive jobs are being removed.
    await assertNoActiveScheduledMerges()
  }

  await discardBranchChangesBeforeBranchDeletion(req.payload, { branch: branch.name, req })

  await req.payload.delete({
    collection: branchMergesCollectionSlug,
    overrideAccess: true,
    req,
    where: req.payload.config.branching.tenant
      ? { branchID: { equals: String(id) } }
      : { branch: { equals: branch.name } },
  })
}
