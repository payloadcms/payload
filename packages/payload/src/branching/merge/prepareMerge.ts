import type { Payload, PayloadRequest } from '../../types/index.js'
import type { ResolvedChange } from '../effectiveOperations.js'
import type { MergeResult } from '../merge.js'
import type { BranchOperation, MergeableChange, MergeWarning } from '../types.js'
import type { BranchMergeValidationError } from '../validation.js'

import { APIError, Forbidden } from '../../errors/index.js'
import { createPayloadRequest } from '../../utilities/createPayloadRequest.js'
import { assertBranchActionAccess } from '../assertBranchActionAccess.js'
import { resolveEffectiveOperations } from '../effectiveOperations.js'
import { MergeValidationSources } from '../mergeValidationSources.js'
import {
  resolveMergeDependencies,
  runGlobalMergePreflight,
  runMergePreflight,
} from '../preflight.js'
import { withoutBranch } from '../resolveBranch.js'
import { selectBranchChanges } from '../selectBranchChanges.js'
import {
  branchChangesCollectionSlug,
  branchesCollectionSlug,
  branchField,
  MAIN_BRANCH,
} from '../types.js'
import {
  createMainBranchRequest,
  defaultBranchMergeValidation,
  validatePendingMerge,
} from '../validation.js'
import { inspectFailedCleanups } from './retryFailedCleanups.js'
import { changeDocID } from './utilities.js'

export type PreparedBranchChange = {
  doc?: unknown
  id: number | string
} & Record<string, unknown>

export type PreparedMerge = {
  applicable: PreparedBranchChange[]
  applicableGlobals: PreparedBranchChange[]
  branchDoc: { id: number | string }
  mergeable: MergeableChange[]
  req: PayloadRequest
  result: MergeResult
  retryableCleanups: MergeableChange[]
}

export const prepareMerge = async ({
  branch,
  dryRun,
  incomingReq,
  isScheduled,
  overrideAccess,
  payload,
  selected,
  user,
}: {
  branch: string
  dryRun: boolean
  incomingReq?: PayloadRequest
  isScheduled: boolean
  overrideAccess: boolean
  payload: Payload
  selected?: (number | string)[]
  user?: NonNullable<PayloadRequest['user']>
}): Promise<PreparedMerge> => {
  const req = incomingReq
    ? withoutBranch({ req: incomingReq })
    : await createPayloadRequest({ branch: false, payload, user })

  // Local workers can inherit an Admin render where Next.js rejects revalidation.
  // Only the isolated merge request should opt out. The caller's data loader is
  // rebuilt from incomingReq and may be reused by subsequent jobs.
  if (isScheduled && req.payloadAPI === 'local' && req.context.disableRevalidate === undefined) {
    req.context.disableRevalidate = true
  }

  if (user) {
    req.user = user
  }

  const branchDocs = await payload.find({
    collection: branchesCollectionSlug,
    limit: 1,
    overrideAccess,
    pagination: false,
    req,
    where: { name: { equals: branch } },
  })
  const branchDoc = branchDocs.docs[0]

  if (!branchDoc) {
    throw new Error(`Branch "${branch}" was not found.`)
  }

  if (!overrideAccess) {
    await assertBranchActionAccess({ action: 'mergeBranch', branchDoc, req })
  }

  const cleanupRetry = dryRun
    ? { handledChangeIDs: new Set<string>(), retryable: [] }
    : await inspectFailedCleanups({ branch, payload, req, selected })
  const retryableCleanups = cleanupRetry.retryable
  const allChanges = await payload.find({
    collection: branchChangesCollectionSlug,
    depth: 0,
    overrideAccess: true,
    pagination: false,
    req,
    sort: 'createdAt',
    where: { branch: { equals: branch } },
  })
  const selectedChanges = selectBranchChanges({
    changes: allChanges.docs,
    excluded: cleanupRetry.handledChangeIDs,
    selected,
  })
  const pending = selectedChanges.filter(
    (change) => change.entityType !== 'global',
  ) as PreparedBranchChange[]
  const pendingGlobals = selectedChanges.filter(
    (change) => change.entityType === 'global',
  ) as PreparedBranchChange[]
  if (payload.config.branching.scope && pendingGlobals.length) {
    throw new Forbidden(req.t)
  }
  const resolved = await resolveEffectiveOperations({ branch, changes: pending, payload, req })
  const { blocked, cycleError, validation } = await checkPendingMerge({
    branch,
    overrideAccess,
    payload,
    pendingGlobals,
    req,
    resolved,
  })
  if (!dryRun && cycleError) {
    throw cycleError
  }
  const hasPreflightErrors = blocked.length > 0 || !validation.valid
  const applicable = hasPreflightErrors ? [] : pending
  const applicableGlobals = hasPreflightErrors ? [] : pendingGlobals
  const mergeable: MergeableChange[] = [
    ...retryableCleanups,
    ...applicable.map((change) => ({
      changeID: change.id,
      collectionSlug: change.collectionSlug as string,
      docID: changeDocID(change),
      entityType: 'collection' as const,
      operation: change.operation as BranchOperation,
    })),
  ]

  mergeable.push(
    ...applicableGlobals.map((change) => ({
      changeID: change.id,
      entityType: 'global' as const,
      globalSlug: change.globalSlug as string,
      operation: 'update' as const,
    })),
  )

  const warnings: MergeWarning[] = []

  for (const change of applicable) {
    if (change.operation === 'create' || !change.baseUpdatedAt) {
      continue
    }

    const collectionSlug = change.collectionSlug as string
    const docID = changeDocID(change)
    const mainDoc = (await payload.db.findOne({
      branch: false,
      collection: collectionSlug,
      req,
      where: {
        and: [{ [branchField]: { equals: MAIN_BRANCH } }, { id: { equals: docID } }],
      },
    })) as null | Record<string, unknown>

    if (
      mainDoc?.updatedAt &&
      new Date(mainDoc.updatedAt as string) > new Date(change.baseUpdatedAt as string)
    ) {
      warnings.push({
        changeID: change.id,
        collectionSlug,
        docID,
        message: `"${collectionSlug}" document ${docID} changed on main after it was branched. Merging will overwrite that change.`,
        reason: 'main-moved',
      })
    }
  }

  return {
    applicable,
    applicableGlobals,
    branchDoc,
    mergeable,
    req,
    result: {
      blocked,
      canMerge: mergeable.length > 0,
      mergeable,
      merged: [],
      validationErrors: validation.errors,
      warnings,
    },
    retryableCleanups,
  }
}

export const revalidatePreparedMerge = async ({
  applicable,
  applicableGlobals,
  branch,
  overrideAccess,
  payload,
  req,
}: {
  applicable: PreparedBranchChange[]
  applicableGlobals: PreparedBranchChange[]
  branch: string
  overrideAccess: boolean
  payload: Payload
  req: PayloadRequest
}): Promise<{
  blocked: MergeResult['blocked']
  isValid: boolean
  validationErrors: BranchMergeValidationError[]
}> => {
  const refreshedResolved = await resolveEffectiveOperations({
    branch,
    changes: applicable,
    payload,
    req,
  })
  const { blocked, cycleError, validation } = await checkPendingMerge({
    branch,
    overrideAccess,
    payload,
    pendingGlobals: applicableGlobals,
    req,
    resolved: refreshedResolved,
  })

  if (cycleError) {
    throw cycleError
  }

  return {
    blocked,
    isValid: blocked.length === 0 && validation.valid,
    validationErrors: validation.errors,
  }
}

async function checkPendingMerge({
  branch,
  overrideAccess,
  payload,
  pendingGlobals,
  req,
  resolved,
}: {
  branch: string
  overrideAccess: boolean
  payload: Payload
  pendingGlobals: PreparedBranchChange[]
  req: PayloadRequest
  resolved: ResolvedChange[]
}) {
  const targetReq = createMainBranchRequest({ req })
  const validationSources = overrideAccess
    ? undefined
    : new MergeValidationSources({
        cacheDocuments: payload.config.branching.validate === defaultBranchMergeValidation,
      })
  const blocked = overrideAccess
    ? []
    : await runMergePreflight({ payload, pending: resolved, req: targetReq, validationSources })
  const blockedGlobals = overrideAccess
    ? []
    : await runGlobalMergePreflight({
        payload,
        pending: pendingGlobals,
        req: targetReq,
        validationSources,
      })

  blocked.push(...blockedGlobals)
  const dependencies = await resolveMergeDependencies({
    initiallyBlocked: blocked,
    payload,
    pending: resolved,
    pendingGlobals,
    req: targetReq,
  })
  blocked.push(...dependencies.blocked)

  const blockedChangeIDs = blocked.length
    ? new Set(blocked.map(({ changeID }) => String(changeID)))
    : undefined
  const validation = await validatePendingMerge({
    branch,
    overrideAccess,
    payload,
    pending: blockedChangeIDs
      ? resolved.filter(({ change }) => !blockedChangeIDs.has(String(change.id)))
      : resolved,
    pendingGlobals: blockedChangeIDs
      ? pendingGlobals.filter(({ id }) => !blockedChangeIDs.has(String(id)))
      : pendingGlobals,
    req: targetReq,
    validationSources,
  })
  const cycleError =
    dependencies.isBlockedOnlyByCycle && validation.valid
      ? new APIError('The selected changes contain a circular dependency.', 409)
      : undefined
  return { blocked, cycleError, validation }
}
