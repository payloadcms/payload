import type { Payload, PayloadRequest } from '../types/index.js'
import type { DiscardOptions } from './discard.js'
import type { BlockedChange } from './preflight.js'
import type { MergeableChange, MergeProgress, MergeWarning } from './types.js'
import type { BranchMergeValidationError } from './validation.js'

import { Forbidden } from '../errors/Forbidden.js'
import { scheduleAfterTransactionRollback } from '../utilities/transactionCallbacks.js'
import { assertBranchUpdateAccess } from './assertBranchUpdateAccess.js'
import { discardBranchChanges } from './discard.js'
import {
  beginBranchMerge,
  createBranchStatusRequest,
  restoreBranchAfterMerge,
} from './merge/branchMergeStatus.js'
import { executeMerge, unknownMergeCommitResultContextKey } from './merge/executeMerge.js'
import { prepareMerge, revalidatePreparedMerge } from './merge/prepareMerge.js'
import { retryFailedCleanups } from './merge/retryFailedCleanups.js'
import { hasPendingBranchMerge, refreshBranchState } from './resolveBranch.js'
import { branchChangesCollectionSlug, branchesCollectionSlug } from './types.js'

export type MergeResult = {
  /** Changes that cannot be applied because of access or an unavailable dependency. */
  blocked: BlockedChange[]
  /** True when at least one selected change can be applied. */
  canMerge: boolean
  mergeable: MergeableChange[]
  merged: MergeableChange[]
  validationErrors: BranchMergeValidationError[]
  warnings: MergeWarning[]
}

/** Options for applying selected branch changes to main. */
export type MergeOptions = {
  branch: string
  /** Change IDs to apply. Omit to apply every pending change. */
  changes?: (number | string)[]
  /**
   * Close the branch once everything it held has been applied.
   *
   * Closing is terminal: a closed branch rejects writes and cannot be merged
   * again. Offered as a choice at merge time rather than implied by merging,
   * because "merge and keep working" and "merge and be done" are both ordinary
   * intents and only the author knows which one this is. Ignored when changes are
   * left behind — a branch with pending work is not finished by definition.
   *
   * @default false
   */
  closeBranch?: boolean
  /** Report what would happen without writing anything. */
  dryRun?: boolean
  /**
   * Called before each change is applied. Awaited, so a slow consumer throttles
   * the merge rather than falling behind it.
   */
  onProgress?: (progress: MergeProgress, req: PayloadRequest) => Promise<void> | void
  /**
   * Skip the per-document permission checks.
   *
   * HTTP callers must pass `false` together with `user`: branch writes are
   * deliberately permissive on the assumption that nothing is real until
   * merge.
   *
   * @default false
   */
  overrideAccess?: boolean
  req?: PayloadRequest
  /**
   * The user whose production permissions the merge is checked against.
   * Defaults to `req.user`.
   */
  user?: NonNullable<PayloadRequest['user']>
}

/**
 * Applies a branch's changes to `main`.
 *
 * Branch data wins outright — there is no field-level reconciliation. What
 * replaces conflict resolution is selection: callers choose which changes to
 * apply, and anything left behind keeps the branch open.
 *
 * Every write runs through the ordinary Local API so that all document hooks,
 * validation and version creation behave exactly as they would for a hand-made
 * edit on main.
 */
export const mergeBranch = (payload: Payload, options: MergeOptions): Promise<MergeResult> =>
  applyBranchMerge({ ...options, isScheduled: false, payload })

/** Only the queue task can apply a scheduled branch. Recheck the scheduling user's access. */
export const mergeScheduledBranch = (
  options: { payload: Payload } & Omit<MergeOptions, 'overrideAccess'>,
): Promise<MergeResult> =>
  applyBranchMerge({ ...options, isScheduled: true, overrideAccess: false })

const applyBranchMerge = async ({
  branch,
  changes: selected,
  closeBranch = false,
  dryRun = false,
  isScheduled,
  onProgress,
  overrideAccess = false,
  payload,
  req: incomingReq,
  user,
}: { isScheduled: boolean; payload: Payload } & MergeOptions): Promise<MergeResult> => {
  const prepared = await prepareMerge({
    branch,
    dryRun,
    incomingReq,
    isScheduled,
    overrideAccess,
    payload,
    selected,
    user,
  })
  const { applicable, applicableGlobals, branchDoc, mergeable, req, result, retryableCleanups } =
    prepared
  const hasChangesToApply =
    applicable.length > 0 || applicableGlobals.length > 0 || retryableCleanups.length > 0

  if (closeBranch && !dryRun && !overrideAccess) {
    await assertBranchUpdateAccess({ branchDoc, req })
  }

  if (dryRun || !hasChangesToApply) {
    return result
  }

  await beginBranchMerge({ branchDocID: branchDoc.id, payload, req })

  try {
    // A job may have committed during preflight. Once the branch is merging,
    // new schedules are refused, so this check also covers cleanup retries.
    if (
      !isScheduled &&
      (await hasPendingBranchMerge({ branch, req: createBranchStatusRequest({ req }) }))
    ) {
      throw new Forbidden(req.t)
    }

    if (retryableCleanups.length) {
      const cleanupRetry = await retryFailedCleanups({ branch, payload, req, selected })
      const retryableChangeIDs = new Set(retryableCleanups.map(({ changeID }) => String(changeID)))
      const retriedChangeIDs = new Set(cleanupRetry.retried.map(({ changeID }) => String(changeID)))
      const currentMergeable = mergeable.filter(
        ({ changeID }) =>
          !retryableChangeIDs.has(String(changeID)) || retriedChangeIDs.has(String(changeID)),
      )

      mergeable.splice(0, mergeable.length, ...currentMergeable)
      result.canMerge = mergeable.length > 0
      result.mergeable = mergeable
      result.merged.push(...cleanupRetry.retried)

      if (applicable.length === 0 && applicableGlobals.length === 0) {
        if (await req.transactionID) {
          await scheduleAfterTransactionRollback({
            callback: () => restoreBranchAfterMerge({ branchDocID: branchDoc.id, payload, req }),
            req,
          })
        }

        const remaining = await payload.count({
          collection: branchChangesCollectionSlug,
          overrideAccess: true,
          req,
          where: { branch: { equals: branch } },
        })
        const mergedAt = new Date().toISOString()

        await payload.update({
          id: branchDoc.id,
          collection: branchesCollectionSlug,
          data:
            remaining.totalDocs === 0
              ? { mergedAt, status: closeBranch ? 'closed' : 'merged' }
              : { mergedAt: null, status: 'open' },
          overrideAccess: true,
          req,
        })

        if (incomingReq) {
          refreshBranchState({ req: incomingReq })
        }

        return result
      }
    }

    await payload.config.branching?.hooks?.beforeMerge?.({
      branch,
      changes: mergeable,
      req,
      warnings: result.warnings,
    })

    const revalidation = await revalidatePreparedMerge({
      applicable,
      applicableGlobals,
      branch,
      overrideAccess,
      payload,
      req,
    })

    if (!revalidation.isValid) {
      result.blocked = revalidation.blocked
      result.canMerge = false
      result.mergeable = []
      result.validationErrors = revalidation.validationErrors

      await restoreBranchAfterMerge({ branchDocID: branchDoc.id, payload, req })

      return result
    }

    return await executeMerge({
      applicable,
      applicableGlobals,
      branch,
      branchDoc,
      closeBranch,
      incomingReq,
      mergeable,
      onProgress,
      overrideAccess,
      payload,
      req,
      result,
    })
  } catch (error) {
    const isCommitResultUnknown =
      (req.context as Record<PropertyKey, unknown>)[unknownMergeCommitResultContextKey] === true

    delete (req.context as Record<PropertyKey, unknown>)[unknownMergeCommitResultContextKey]

    if (!isCommitResultUnknown) {
      try {
        await restoreBranchAfterMerge({ branchDocID: branchDoc.id, payload, req })
      } catch (restoreError) {
        payload.logger.error({
          err: restoreError,
          msg: `Failed to restore branch "${branch}" after a merge error`,
        })
      }
    }

    throw error
  }
}

/** Returns Local API methods for discarding and merging branch changes. */
export const getBranchesLocalAPI = (payload: Payload) => ({
  discard: (options: DiscardOptions) => discardBranchChanges(payload, options),
  merge: (options: MergeOptions) => mergeBranch(payload, options),
})
