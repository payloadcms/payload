import type { Document, PayloadRequest } from '../../../types/index.js'
import type { UploadTransformer } from '../../transformers/types.js'
import type { PlannedHookOwner, UploadPlan } from '../../transformState/planUpload.js'

import { ValidationError } from '../../../errors/ValidationError.js'
import { planUploadPipeline, resolveTransformKeyCoverage } from '../../transformState/planUpload.js'
import { isFocalPointKey } from '../../transformState/transformKeyClaims.js'
import { toFileUploadError } from '../utils/toFileUploadError.js'

/** A plan made before the source was read, for `planUploadStages` to reuse. */
export type EarlierUploadPlan = {
  isAppliedAtRequest: boolean
  /** The hook variants that the rebuild keeps as stored. */
  keptVariantNames: string[]
  plan: UploadPlan
}

export type UploadStages = {
  /** A coverage error for the declared MIME type, which content detection may still change. */
  deferredCoverageError?: { error: unknown }
  /**
   * The variants owners whose `transformVariant` builds stored variants. Empty when
   * `isAppliedAtRequest`.
   */
  hookOwners: PlannedHookOwner[]
  /** Request-time stages apply the saved keys, so the default file is not stored. */
  isAppliedAtRequest: boolean
  /**
   * The hook variants whose stored entries stay, because none of the keys they use changed. Their
   * hooks do not run. Empty unless the stages reuse the rebuild plan.
   */
  keptVariantNames: string[]
  /** The upload stages that build stored files. Empty when `isAppliedAtRequest`. */
  pipeline: UploadTransformer[]
  /** The plan for the file's MIME type. `plan.claims` holds the keys each planned stage applies. */
  plan: UploadPlan
}

/**
 * Plans the upload stages for a file of this MIME type, and decides whether the saved keys are
 * applied by upload stages or at request time. A plan made before the file was read is reused
 * when the MIME type is the same.
 */
export async function planUploadStages({
  canApplyAtRequest,
  collectionSlug,
  deferCoverageValidation = false,
  documentID,
  earlierPlan,
  mimeType,
  pipelineDoc,
  pipelineOriginalDoc,
  req,
}: {
  /** False when no original would be stored for request-time stages to start from. */
  canApplyAtRequest: boolean
  collectionSlug: string
  /** Return a coverage error so the caller can check the file contents before failing. */
  deferCoverageValidation?: boolean
  documentID?: number | string
  /** The rebuild plan, made with the stored MIME type before the stored file was read. */
  earlierPlan?: EarlierUploadPlan
  mimeType: string
  pipelineDoc: Document
  pipelineOriginalDoc: Readonly<Document>
  req: PayloadRequest
}): Promise<UploadStages> {
  let plan: UploadPlan

  try {
    plan =
      earlierPlan?.plan.mimeType === mimeType
        ? earlierPlan.plan
        : await planUploadPipeline({
            collectionSlug,
            mimeType,
            pipelineDoc,
            pipelineOriginalDoc,
            req,
          })
  } catch (err) {
    throw toFileUploadError({ err, req })
  }

  let isAppliedAtRequest = false
  let deferredCoverageError: { error: unknown } | undefined

  if (plan === earlierPlan?.plan) {
    isAppliedAtRequest = earlierPlan.isAppliedAtRequest
  } else {
    try {
      const coverage = await resolveTransformKeyCoverage({
        // Request-time stages start from the stored original, so one must be stored.
        canApplyAtRequest,
        collectionSlug,
        documentID,
        mimeType,
        pipelineDoc,
        pipelineOriginalDoc,
        plan,
        req,
      })
      isAppliedAtRequest = coverage.isAppliedAtRequest
    } catch (err) {
      const error = toFileUploadError({ err, req })
      if (!deferCoverageValidation || !(err instanceof ValidationError)) {
        throw error
      }
      deferredCoverageError = { error }
    }
  }

  return {
    // Like upload stages, hook owners build stored files, so they do not run either.
    hookOwners: isAppliedAtRequest ? [] : plan.hookOwners,
    isAppliedAtRequest,
    // The kept variants were planned for the rebuild plan's hook owners, so a new plan keeps none.
    keptVariantNames:
      !isAppliedAtRequest && plan === earlierPlan?.plan ? earlierPlan.keptVariantNames : [],
    // Upload stages build stored files. A default file built at request time has none to build.
    pipeline: isAppliedAtRequest ? [] : plan.pipeline,
    plan,
    ...(deferredCoverageError && { deferredCoverageError }),
  }
}

/**
 * The saved keys without the ones that the planned stages claim. A duplicate of a stored upload
 * is made from the source's main file, which already has those keys applied, so the copy drops
 * them and they are not applied twice. A focal point only guides sizes, so it is kept.
 */
export function withoutAppliedKeys({
  stages,
  transforms,
}: {
  stages: Pick<UploadStages, 'plan'>
  transforms: NonNullable<Document['_transforms']>
}): Document['_transforms'] {
  const appliedKeys = [...stages.plan.claims.values()].flat().filter((key) => !isFocalPointKey(key))
  const keptTransforms = Object.fromEntries(
    Object.entries(transforms).filter(([key]) => !appliedKeys.includes(key)),
  )

  return Object.keys(keptTransforms).length ? keptTransforms : null
}
