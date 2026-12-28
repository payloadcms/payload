import type { Document, PayloadRequest } from '../../types/index.js'
import type { HookVariantOwner } from '../getVariantOwners.js'
import type { PlannedTransformerPipeline } from '../transformers/planTransformerPipeline.js'
import type { CanTransformArgs, UploadTransformer } from '../transformers/types.js'
import type { FileSizes, VariantsOwner } from '../types.js'

import { ValidationError } from '../../errors/ValidationError.js'
import { getHookVariantOwners, getVariantOwners } from '../getVariantOwners.js'
import { isRequestTimeFile } from '../isRequestTimeFile.js'
import { getCollectionTransformers } from '../transformers/getCollectionTransformers.js'
import {
  getCandidateTransformers,
  getCanTransformResult,
  isEligible,
  planTransformerPipeline,
} from '../transformers/planTransformerPipeline.js'
import { getChangedTransformKeys } from './getChangedTransformKeys.js'
import { getTransformKeyCoverageErrors } from './getTransformKeyCoverageErrors.js'
import { planPersistedDefaultStages } from './planPersistedDefaultStages.js'
import { isClaimRequired, isFocalPointKey } from './transformKeyClaims.js'

/** A variants owner whose `transformVariant` makes its stored variants for this upload. */
export type PlannedHookOwner = {
  /** The `options` from the transformer's own `canTransform` result, or `undefined`. */
  options: unknown
} & HookVariantOwner

export type UploadPlan = {
  /** The variants owners whose `transformVariant` runs, in the order they registered. */
  hookOwners: PlannedHookOwner[]
  mimeType: string
} & PlannedTransformerPipeline

/**
 * What an upload with no new file does with its stored file.
 * - `keep`: nothing changes the file, so the stored files stay.
 * - `rebuild`: upload stages build new files from the stored file.
 * - `applyAtRequest`: request-time stages apply the saved keys, so no file is read or written.
 * - `copyForRequest`: a copy reads the source's original to store its own, and request-time stages
 *   apply the saved keys. No upload stage runs.
 */
export type UploadRebuildOutcome = 'applyAtRequest' | 'copyForRequest' | 'keep' | 'rebuild'

type PlanArgs = {
  collectionSlug: string
  pipelineDoc: Document
  pipelineOriginalDoc: Readonly<Document>
  req: PayloadRequest
}

/**
 * Decides whether an upload without a new file rebuilds from the stored file. A rebuild is planned
 * with the stored MIME type, so a key that cannot be applied fails before the stored file is read.
 * When request-time stages apply the saved keys, an update writes no file, and only a copy reads
 * the stored original.
 */
export async function planUploadRebuild({
  canApplyAtRequest,
  canKeepStoredVariants = false,
  documentID,
  hasCropOrFocalPointEdit,
  hasCropOrResizeEdit,
  hasFocalPointEdit,
  isDuplicating,
  isExternalSource,
  previousTransforms,
  storedMimeType,
  storedVariants,
  ...planArgs
}: {
  /** False when no original would be stored for request-time stages to start from. */
  canApplyAtRequest: boolean
  /**
   * Whether a rebuild can keep the stored variants whose keys did not change. Only an update that
   * rebuilds from its retained original can keep them.
   */
  canKeepStoredVariants?: boolean
  documentID?: number | string
  /**
   * A crop or resize in `uploadEdits`, or a focal point that differs from the stored one
   * (`shouldReupload`). These triggers rebuilt the file before claims existed.
   */
  hasCropOrFocalPointEdit: boolean
  /** A crop or resize sent in the `uploadEdits` query. */
  hasCropOrResizeEdit: boolean
  /**
   * A focal point in the edits that differs from the stored one (`isFocalPointEdit`). A saved crop
   * that the edits apply again is not one.
   */
  hasFocalPointEdit: boolean
  isDuplicating: boolean
  isExternalSource: boolean
  /** The stored `_transforms` on an update; `undefined` when there is nothing to compare. */
  previousTransforms: Document['_transforms'] | undefined
  storedMimeType: string | undefined
  /** The document's stored variants before this operation. */
  storedVariants?: FileSizes
} & PlanArgs): Promise<{
  /** The hook variants that a rebuild keeps as stored. See `getKeptVariantNames`. */
  keptVariantNames: string[]
  outcome: UploadRebuildOutcome
  rebuildPlan?: UploadPlan
}> {
  if (isExternalSource) {
    return { keptVariantNames: [], outcome: 'rebuild' }
  }

  const changedKeys = getChangedKeys({
    hasCropOrResizeEdit,
    hasFocalPointEdit,
    next: planArgs.pipelineDoc._transforms,
    previous: previousTransforms,
  })
  const hasNonFocalPointChange = changedKeys.some((key) => !isFocalPointKey(key))

  if (!isDuplicating && !hasNonFocalPointChange && !hasCropOrFocalPointEdit) {
    return { keptVariantNames: [], outcome: 'keep' }
  }

  if (!storedMimeType) {
    return { keptVariantNames: [], outcome: 'rebuild' }
  }

  const rebuildPlan = await planUploadPipeline({ ...planArgs, mimeType: storedMimeType })
  // Planned once, and only when the rebuild decision or the keep rule needs it.
  let storedVariantInputs: Promise<StoredVariantInputs[]> | undefined
  const getVariantInputs = (): Promise<StoredVariantInputs[]> =>
    (storedVariantInputs ??= getStoredVariantInputs({
      ...planArgs,
      hookOwners: rebuildPlan.hookOwners,
      storedVariants: storedVariants ?? {},
    }))
  const hasRequiredChange =
    isDuplicating || hasCropOrResizeEdit || changedKeys.some(isClaimRequired)
  const shouldRebuild =
    hasRequiredChange ||
    (await hasUsedOptionalChange({ changedKeys, getVariantInputs, plan: rebuildPlan }))

  if (!shouldRebuild) {
    return { keptVariantNames: [], outcome: 'keep', rebuildPlan }
  }

  const { isAppliedAtRequest } = await resolveTransformKeyCoverage({
    ...planArgs,
    canApplyAtRequest,
    documentID,
    mimeType: storedMimeType,
    plan: rebuildPlan,
  })

  if (!isAppliedAtRequest) {
    return {
      keptVariantNames:
        canKeepStoredVariants && !isDuplicating
          ? getKeptVariantNames({ changedKeys, variantInputs: await getVariantInputs() })
          : [],
      outcome: 'rebuild',
      rebuildPlan,
    }
  }

  return {
    keptVariantNames: [],
    outcome: isDuplicating ? 'copyForRequest' : 'applyAtRequest',
    rebuildPlan,
  }
}

/**
 * The `_transforms` keys that changed. An edit sent through `uploadEdits`, `focalX` or `focalY`
 * predates `_transforms`, so it counts too: a crop or resize counts as a `crop` change, and a
 * focal point that differs from the stored one as a `focalPoint` change.
 */
function getChangedKeys({
  hasCropOrResizeEdit,
  hasFocalPointEdit,
  next,
  previous,
}: {
  hasCropOrResizeEdit: boolean
  hasFocalPointEdit: boolean
  next: Document['_transforms']
  /** `undefined` when there is nothing to compare. */
  previous: Document['_transforms'] | undefined
}): string[] {
  const changedKeys = new Set(
    previous === undefined ? [] : getChangedTransformKeys({ next, previous }),
  )

  if (hasCropOrResizeEdit) {
    changedKeys.add('crop')
  }

  if (hasFocalPointEdit) {
    changedKeys.add('focalPoint')
  }

  return [...changedKeys]
}

/** A stored hook variant, and the keys that made it. */
type StoredVariantInputs = {
  /**
   * Its owner's `usesTransformKeys`, and the keys that the later stages claim when they run on it.
   * The variant is out of date when one of them changes.
   */
  inputKeys: string[]
  /**
   * False when the owner did not say which keys it uses (`usesTransformKeys`). It may not have
   * run for the stored file, so the variant is made again on every rebuild.
   */
  isKeepable: boolean
  variantName: string
}

/**
 * The inputs of each stored variant of the planned hook owners. The later stages are planned as
 * after the hook (`planVariantStages`), for the stored variant's MIME type. A variant with no stored
 * file (such as one saved as null), no stored MIME type, or a request-time file is left out: no
 * later stage ran on a stored file, and a rebuild makes it again.
 */
async function getStoredVariantInputs({
  hookOwners,
  storedVariants,
  ...planArgs
}: {
  hookOwners: PlannedHookOwner[]
  storedVariants: FileSizes
} & PlanArgs): Promise<StoredVariantInputs[]> {
  const variantInputs: StoredVariantInputs[] = []

  for (const { owner, transformer } of hookOwners) {
    for (const variantName of owner.variantNames) {
      const storedEntry = storedVariants[variantName]

      if (
        typeof storedEntry?.filename !== 'string' ||
        typeof storedEntry.mimeType !== 'string' ||
        isRequestTimeFile({ entry: storedEntry })
      ) {
        continue
      }

      const usedKeys = owner.variantTransformKeys?.[variantName]
      const laterStages = await planVariantStages({
        ...planArgs,
        mimeType: storedEntry.mimeType,
        ownerTransformer: transformer,
        variantName,
      })

      variantInputs.push({
        inputKeys: [...(usedKeys ?? []), ...[...laterStages.claims.values()].flat()],
        isKeepable: usedKeys !== undefined,
        variantName,
      })
    }
  }

  return variantInputs
}

/**
 * The hook variants that a rebuild keeps as stored: the keepable stored variants whose inputs did
 * not change (see `getStoredVariantInputs`). A kept variant's hook is not called, and no stage runs
 * on it. Every other variant is made again.
 */
function getKeptVariantNames({
  changedKeys,
  variantInputs,
}: {
  changedKeys: string[]
  variantInputs: StoredVariantInputs[]
}): string[] {
  return variantInputs
    .filter(
      ({ inputKeys, isKeepable }) =>
        isKeepable && !inputKeys.some((key) => changedKeys.includes(key)),
    )
    .map(({ variantName }) => variantName)
}

/**
 * Whether a changed key that rebuilds the file only when it is used, a focal point or a custom key,
 * is claimed by a planned stage, is in the `usesTransformKeys` of a variant of a planned hook
 * owner, or is claimed by a later stage that runs on a stored variant. The variants' later stages
 * are planned only when the other checks find no such key.
 */
async function hasUsedOptionalChange({
  changedKeys,
  getVariantInputs,
  plan,
}: {
  changedKeys: string[]
  getVariantInputs: () => Promise<StoredVariantInputs[]>
  plan: UploadPlan
}): Promise<boolean> {
  const isOptionalChange = (key: string): boolean =>
    !isClaimRequired(key) && changedKeys.includes(key)

  if (
    plan.pipeline.some((transformer) => plan.claims.get(transformer)?.some(isOptionalChange)) ||
    plan.hookOwners.some(({ owner }) =>
      Object.values(owner.variantTransformKeys ?? {}).some((keys) => keys.some(isOptionalChange)),
    )
  ) {
    return true
  }

  if (!changedKeys.some((key) => !isClaimRequired(key))) {
    return false
  }

  return (await getVariantInputs()).some(({ inputKeys }) => inputKeys.some(isOptionalChange))
}

/** Plans the upload pipeline for one MIME type, without checking claims. */
export async function planUploadPipeline({
  mimeType,
  ...planArgs
}: { mimeType: string } & PlanArgs): Promise<UploadPlan> {
  const { collectionSlug, req } = planArgs
  const canTransformArgs = getUploadCanTransformArgs({ ...planArgs, mimeType })
  const transformers = getCollectionTransformers({ collectionSlug, req })
  const plan = await planTransformerPipeline({
    args: canTransformArgs,
    capability: 'transformFile',
    transformers,
  })
  const hookOwners = await planHookOwners({ args: canTransformArgs, stagePlan: plan, transformers })

  return { ...plan, hookOwners, mimeType }
}

/**
 * Plans the `transformFile` stages that run on one variant file after its owner's hook returns it.
 * They are planned from the variant file's own MIME type, which can differ from the upload's: the
 * JPEG poster of a video gets the image stages. Each stage's `canTransform` gets `variantName`, so
 * a stage can decline variant runs. The owner does not run on its own variant.
 */
export function planVariantStages({
  mimeType,
  ownerTransformer,
  variantName,
  ...planArgs
}: {
  /** The variant file's MIME type. */
  mimeType: string
  ownerTransformer: UploadTransformer
  variantName: string
} & Omit<PlanArgs, 'pipelineDoc'>): Promise<PlannedTransformerPipeline> {
  const transformers = getCollectionTransformers(planArgs).filter(
    (transformer) => transformer !== ownerTransformer,
  )

  return planTransformerPipeline({
    args: getUploadCanTransformArgs({ ...planArgs, mimeType, variantName }),
    capability: 'transformFile',
    transformers,
  })
}

/**
 * The `canTransform` arguments for planning an upload of one MIME type. `variantName` is set for
 * a variant run, and left out for the main file.
 */
function getUploadCanTransformArgs({
  collectionSlug,
  mimeType,
  pipelineOriginalDoc,
  req,
  variantName,
}: { mimeType: string; variantName?: string } & Omit<PlanArgs, 'pipelineDoc'>): CanTransformArgs {
  return {
    collectionSlug,
    doc: pipelineOriginalDoc,
    mimeType,
    operation: 'upload',
    originalDoc: pipelineOriginalDoc,
    req,
    ...(variantName !== undefined && { variantName }),
  }
}

/**
 * The variants owners for this MIME type whose `transformVariant` runs. Each one runs only when
 * its own `canTransform` passes. A transformer that is also an upload stage was already asked by
 * the stage plan, so its result and options are reused and `canTransform` is not called again.
 */
async function planHookOwners({
  args,
  stagePlan,
  transformers,
}: {
  args: CanTransformArgs
  stagePlan: PlannedTransformerPipeline
  transformers: UploadTransformer[]
}): Promise<PlannedHookOwner[]> {
  const upload = args.req.payload.collections?.[args.collectionSlug]?.config.upload
  const stageCandidates = getCandidateTransformers({
    capability: 'transformFile',
    mimeType: args.mimeType,
    transformers,
  })
  const plannedHookOwners: PlannedHookOwner[] = []

  for (const hookOwner of getHookVariantOwners({ mimeType: args.mimeType, transformers, upload })) {
    const { transformer } = hookOwner

    if (stagePlan.pipeline.includes(transformer)) {
      plannedHookOwners.push({ ...hookOwner, options: stagePlan.options.get(transformer) })
      continue
    }

    // A stage candidate that is not in the plan already returned false.
    if (stageCandidates.includes(transformer)) {
      continue
    }

    const result = await getCanTransformResult({ args, transformer })

    if (isEligible({ result })) {
      plannedHookOwners.push({
        ...hookOwner,
        options: typeof result === 'object' ? result.options : undefined,
      })
    }
  }

  return plannedHookOwners
}

/**
 * Decides where the saved keys are applied. Planned upload stages apply them into a stored file.
 * When those leave a key with no claim, request-time stages can apply every saved key instead: the
 * default file is then built when it is requested, and only the original is stored. When both kinds
 * claim a key, the upload stage wins. Fails before any file work when neither covers the keys.
 */
export async function resolveTransformKeyCoverage({
  canApplyAtRequest,
  collectionSlug,
  documentID,
  mimeType,
  pipelineDoc,
  pipelineOriginalDoc,
  plan,
  req,
}: {
  /** False when no original would be stored for request-time stages to start from. */
  canApplyAtRequest: boolean
  documentID?: number | string
  mimeType: string
  plan: PlannedTransformerPipeline
} & PlanArgs): Promise<{ isAppliedAtRequest: boolean }> {
  const errors = getTransformKeyCoverageErrors({
    claims: plan.claims,
    transforms: pipelineDoc._transforms,
  })

  if (errors.length === 0) {
    return { isAppliedAtRequest: false }
  }

  const uploadClaimedKeys = new Set([...plan.claims.values()].flat())
  const hasOnlyUnclaimedKeys = errors.every(
    ({ path }) => !uploadClaimedKeys.has(path.slice('_transforms.'.length)),
  )
  // Every output must apply the saved keys. Sizes are stored at upload unless their owner builds
  // them at request time, so each owner of this MIME type must be a request-time stage too.
  const upload = req.payload.collections?.[collectionSlug]?.config.upload
  const owners = getVariantOwners({ mimeType, upload })
  // A file with no variants owner for its MIME type gets no variants, so only the main file must
  // apply the saved keys.
  const requiredSlugs = owners.length > 0 ? owners.map(({ slug }) => slug) : [undefined]
  let canBuildEveryOutputAtRequest = canApplyAtRequest && hasOnlyUnclaimedKeys

  for (const requiredTransformerSlug of requiredSlugs) {
    canBuildEveryOutputAtRequest =
      canBuildEveryOutputAtRequest &&
      (await canBuildAtRequest({
        collectionSlug,
        documentID,
        mimeType,
        pipelineDoc,
        pipelineOriginalDoc,
        req,
        requiredTransformerSlug,
      }))
  }

  if (canBuildEveryOutputAtRequest) {
    return { isAppliedAtRequest: true }
  }

  // An owner that builds this type's variants on request explains why no stage applies the key.
  const ownerMessage = getRequestTimeOwnerMessage({
    canApplyAtRequest,
    collectionSlug,
    mimeType,
    owners,
    req,
  })
  const reportedErrors = errors.map((error) =>
    ownerMessage && !uploadClaimedKeys.has(error.path.slice('_transforms.'.length))
      ? { ...error, message: ownerMessage }
      : error,
  )

  throw new ValidationError({ collection: collectionSlug, errors: reportedErrors, req }, req.t)
}

/** Fails before any file work when a saved key has no claiming stage, or more than one. */
export function assertTransformKeysCovered({
  collectionSlug,
  pipelineDoc,
  plan,
  req,
}: {
  plan: PlannedTransformerPipeline
} & Pick<PlanArgs, 'collectionSlug' | 'pipelineDoc' | 'req'>): void {
  const errors = getTransformKeyCoverageErrors({
    claims: plan.claims,
    transforms: pipelineDoc._transforms,
  })

  if (errors.length > 0) {
    throw new ValidationError({ collection: collectionSlug, errors, req }, req.t)
  }
}

/**
 * Whether request-time stages can build a file of this MIME type from the original, applying every
 * saved key. With `requiredTransformerSlug`, that transformer must also be one of the stages.
 */
export async function canBuildAtRequest({
  requiredTransformerSlug,
  ...buildArgs
}: {
  requiredTransformerSlug?: string
} & RequestTimeBuildArgs): Promise<boolean> {
  return isBuildableAtRequest({
    requestTimeBuild: await planRequestTimeBuild(buildArgs),
    requiredTransformerSlug,
  })
}

type RequestTimeBuildArgs = {
  documentID?: number | string
  mimeType: string
} & PlanArgs

export type RequestTimeBuildPlan = Awaited<ReturnType<typeof planPersistedDefaultStages>>

/**
 * Plans the request-time stages that would build a file of this MIME type from the original. Check
 * the result with `isBuildableAtRequest`. Use both to check more than one condition on one plan.
 */
export function planRequestTimeBuild({
  collectionSlug,
  documentID,
  mimeType,
  pipelineDoc,
  pipelineOriginalDoc,
  req,
}: RequestTimeBuildArgs): Promise<RequestTimeBuildPlan> {
  return planPersistedDefaultStages({
    collectionSlug,
    doc: pipelineOriginalDoc,
    documentID,
    mimeType,
    req,
    transforms: pipelineDoc._transforms,
  })
}

/**
 * Whether a planned request-time build has stages that apply every saved key. With
 * `requiredTransformerSlug`, that transformer must also be one of the stages.
 */
export function isBuildableAtRequest({
  requestTimeBuild: { coverageErrors, plan },
  requiredTransformerSlug,
}: {
  requestTimeBuild: RequestTimeBuildPlan
  requiredTransformerSlug?: string
}): boolean {
  return (
    plan.pipeline.length > 0 &&
    (requiredTransformerSlug === undefined ||
      plan.pipeline.some((transformer) => transformer.slug === requiredTransformerSlug)) &&
    coverageErrors.length === 0
  )
}

/**
 * Whether a planned request-time build can build a variant. The variant's owner for the file's
 * MIME type (`getVariantOwner`) must be one of the stages.
 */
export function areVariantsBuildableAtRequest({
  requestTimeBuild,
  variantsOwnerSlug,
}: {
  requestTimeBuild: RequestTimeBuildPlan
  variantsOwnerSlug?: string
}): boolean {
  return (
    Boolean(variantsOwnerSlug) &&
    isBuildableAtRequest({ requestTimeBuild, requiredTransformerSlug: variantsOwnerSlug })
  )
}

/**
 * The error message for a key that no upload stage applies, when owners with no `transformVariant`
 * build this MIME type's variants on request. It says why request-time stages cannot apply the
 * key, and names the owners by slug. `undefined` when there is no such owner.
 */
function getRequestTimeOwnerMessage({
  canApplyAtRequest,
  collectionSlug,
  mimeType,
  owners,
  req,
}: {
  canApplyAtRequest: boolean
  collectionSlug: string
  mimeType: string
  owners: VariantsOwner[]
  req: PayloadRequest
}): string | undefined {
  const transformers = getCollectionTransformers({ collectionSlug, req })
  const requestTimeSlugs = owners
    .filter(
      ({ slug }) =>
        typeof transformers.find((transformer) => transformer.slug === slug)?.transformVariant !==
        'function',
    )
    .map(({ slug }) => `"${slug}"`)

  if (requestTimeSlugs.length === 0) {
    return undefined
  }

  const vars = {
    collection: collectionSlug,
    count: requestTimeSlugs.length,
    mimeType,
    // In the request's language, for example `"a" and "b"` in English. Payload's language keys,
    // such as `zhTw`, are not all BCP 47 tags, so the list uses the language's date-fns tag.
    owners: new Intl.ListFormat(req.i18n.dateFNSKey, { type: 'conjunction' }).format(
      requestTimeSlugs,
    ),
  }

  return canApplyAtRequest
    ? req.t('upload:transformKeyNotAppliedAtRequest', vars)
    : req.t('upload:transformKeyNeedsStoredOriginal', vars)
}
