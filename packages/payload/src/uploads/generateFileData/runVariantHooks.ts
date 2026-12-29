import type { Document, PayloadRequest } from '../../types/index.js'
import type { FileSource, TransformVariantResult } from '../transformers/types.js'
import type { PlannedHookOwner } from '../transformState/planUpload.js'
import type { VariantResult } from './variantResult.js'

import { TransformerContractError } from '../../errors/TransformerContractError.js'
import { mapWithConcurrency } from '../sessions/storageHelpers.js'
import { transformUploadFile } from '../transformers/transformUploadFile.js'
import { planVariantStages } from '../transformState/planUpload.js'

/** How many `transformVariant` calls of one owner run at once. */
const VARIANT_HOOK_CONCURRENCY = 4

/**
 * Makes one hook owner's stored variants. Core calls the owner's `transformVariant` once for each
 * variant in `variantNames`, up to 4 at once, then runs the later stages on each result. The later
 * stages are planned from the variant file's own MIME type, so an image stage runs on the image
 * poster of a video. The results are in `variantNames` order, so file names are given in the same
 * order every time. A skipped variant has no file, so it is saved as null, as a Sharp size
 * that is too small to make is. After a call fails, no new call starts, and this fails after the
 * running calls finish.
 */
export async function runVariantHooks({
  collectionSlug,
  doc,
  hookOwner: { options, transformer: ownerTransformer },
  originalSource,
  pipelineOriginalDoc,
  req,
  signal,
  source,
  variantNames,
}: {
  collectionSlug: string
  /** A read-only copy of the main file's result, shared by every variant. */
  doc: Readonly<Document>
  hookOwner: PlannedHookOwner
  /** The incoming file, before any stage ran. */
  originalSource: FileSource
  pipelineOriginalDoc: Readonly<Document>
  req: PayloadRequest
  signal: AbortSignal
  /** The main file after the pipeline. */
  source: FileSource
  /**
   * The owner's variants to make, in its `variantNames` order. The variants that the rebuild keeps
   * as stored are left out.
   */
  variantNames: string[]
}): Promise<VariantResult[]> {
  return mapWithConcurrency({
    concurrency: VARIANT_HOOK_CONCURRENCY,
    items: variantNames,
    mapper: async (variantName): Promise<VariantResult> => {
      const fieldPath = `variants.${variantName}` as const
      const result = getValidVariantResult({
        result: await ownerTransformer.transformVariant({
          collectionSlug,
          doc,
          options,
          originalSource,
          req,
          signal,
          source,
          variantName,
        }),
        transformerSlug: ownerTransformer.slug,
        variantName,
      })

      if (result.status === 'skip') {
        return { fieldPath }
      }

      const laterStages = await planVariantStages({
        collectionSlug,
        mimeType: result.file.type,
        ownerTransformer,
        pipelineOriginalDoc,
        req,
        variantName,
      })
      const file = await transformUploadFile({
        claims: laterStages.claims,
        collectionSlug,
        doc,
        file: result.file,
        getOptions: (transformer) => laterStages.options.get(transformer),
        originalDoc: pipelineOriginalDoc,
        originalSource,
        pipeline: laterStages.pipeline,
        req,
        variantName,
      })
      // A later stage can change the file, so the hook's size is kept only for its own file.
      const isHookFile = file === result.file

      return {
        fieldPath,
        file,
        height: isHookFile ? result.height : undefined,
        mimeType: file.type,
        width: isHookFile ? result.width : undefined,
      }
    },
  })
}

/**
 * A transformer written in JavaScript has no type checks, so the result is checked before core
 * plans stages from its file type.
 */
function getValidVariantResult({
  result,
  transformerSlug,
  variantName,
}: {
  result: TransformVariantResult | undefined
  transformerSlug: string
  variantName: string
}): TransformVariantResult {
  if (result?.status === 'skip') {
    return result
  }

  // The file's type picks the later stages, so a file with no type cannot be finished.
  if (result?.status === 'complete' && result.file?.type) {
    return result
  }

  throw new TransformerContractError(
    `The "${transformerSlug}" transformer's transformVariant returned an invalid result for the "${variantName}" variant. Return { status: 'skip' }, or { status: 'complete', file } with a File that has a type.`,
  )
}
