import type { CanTransformArgs, CanTransformResult, UploadTransformer } from './types.js'

import { TransformerContractError } from '../../errors/TransformerContractError.js'
import { matchesMimeType } from './matchesMimeType.js'

export type PlannedTransformerPipeline = {
  /** The `_transforms` keys each planned transformer claims. Empty when it claims none. */
  claims: Map<UploadTransformer, string[]>
  /**
   * The `options` each planned transformer returned. A transformer that returned none has no
   * entry. One plan is one phase, so a transformer has at most one entry.
   */
  options: Map<UploadTransformer, unknown>
  pipeline: UploadTransformer[]
}

/**
 * Builds the fixed, ordered list of transformers eligible for one upload or
 * dynamic-request operation. Pure and side-effect-free beyond invoking each
 * candidate's own `canTransform`: it never calls `transformFile`/`handleRequest`
 * and performs no storage or access work. A thrown/rejected `canTransform` aborts
 * planning immediately rather than being treated as `false`.
 */
export async function planTransformerPipeline({
  args,
  capability,
  transformers,
}: {
  args: CanTransformArgs
  capability: TransformerCapability
  transformers: UploadTransformer[]
}): Promise<PlannedTransformerPipeline> {
  const claims = new Map<UploadTransformer, string[]>()
  const options = new Map<UploadTransformer, unknown>()
  const pipeline: UploadTransformer[] = []

  for (const transformer of getCandidateTransformers({
    capability,
    mimeType: args.mimeType,
    transformers,
  })) {
    const result = await getCanTransformResult({ args, transformer })

    if (!isEligible({ result })) {
      continue
    }

    claims.set(transformer, getHandledTransformKeys({ result, transformer }))
    if (typeof result === 'object' && result.options !== undefined) {
      options.set(transformer, result.options)
    }

    pipeline.push(transformer)
  }

  return { claims, options, pipeline }
}

/** The transformer's own `canTransform` result. A transformer without one is always eligible. */
export async function getCanTransformResult({
  args,
  transformer,
}: {
  args: CanTransformArgs
  transformer: UploadTransformer
}): Promise<CanTransformResult> {
  return typeof transformer.canTransform === 'function' ? transformer.canTransform(args) : true
}

/** Whether a `canTransform` result lets the transformer run. */
export function isEligible({ result }: { result: CanTransformResult }): boolean {
  return result === true || (typeof result === 'object' && result?.canTransform === true)
}

/**
 * The transformers that implement `capability` and declare a MIME pattern matching
 * `mimeType`, before `canTransform` narrows them. Runs no application-defined code,
 * so it is safe to call before access control has been checked.
 */
export function getCandidateTransformers({
  capability,
  mimeType,
  transformers,
}: {
  capability: TransformerCapability
  mimeType: string
  transformers: UploadTransformer[]
}): UploadTransformer[] {
  return transformers.filter(
    (transformer) =>
      typeof transformer[capability] === 'function' &&
      transformer.mimeTypes.some((pattern) => matchesMimeType({ mimeType, pattern })),
  )
}

type TransformerCapability = 'handleRequest' | 'transformFile'

/**
 * The `handledTransformKeys` of a `canTransform` result, or `[]`. Fails with a contract error that
 * names the transformer when the value is not an array of non-empty strings.
 */
export function getHandledTransformKeys({
  result,
  transformer,
}: {
  result: CanTransformResult
  transformer: UploadTransformer
}): string[] {
  const keys = typeof result === 'object' ? result.handledTransformKeys : undefined

  if (keys === undefined) {
    return []
  }

  if (!Array.isArray(keys) || keys.some((key) => typeof key !== 'string' || key.length === 0)) {
    throw new TransformerContractError(
      `The "${transformer.slug}" transformer returned an invalid \`handledTransformKeys\`: expected an array of non-empty strings.`,
    )
  }

  return keys
}
