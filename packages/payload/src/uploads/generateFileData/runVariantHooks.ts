import type { Document, PayloadRequest } from '../../types/index.js'
import type { TransformVariantResult } from '../transformers/types.js'
import type { UploadTransformation } from '../transformers/uploadTransformerBridge.js'
import type { PlannedHookOwner } from '../transformState/planUpload.js'

import { TransformerContractError } from '../../errors/TransformerContractError.js'
import { createFileSource } from '../transformers/createFileSource.js'
import { transformUploadFile } from '../transformers/transformUploadFile.js'
import { planVariantStages } from '../transformState/planUpload.js'

/**
 * Makes one hook owner's stored variants. Core calls the owner's `transformVariant` once for each
 * variant in `variantNames`, then runs the later stages on each result. The later stages are
 * planned from the variant file's own MIME type, so an image stage runs on the image poster of a
 * video. A skipped variant has no file, so it is saved as null, as a Sharp size that is too small
 * to make is.
 */
export async function runVariantHooks({
  collectionSlug,
  doc,
  hookOwner: { options, transformer: ownerTransformer },
  mainFile,
  originalFile,
  pipelineOriginalDoc,
  req,
  signal,
  variantNames,
}: {
  collectionSlug: string
  /** A read-only copy of the main file's result, shared by every variant. */
  doc: Readonly<Document>
  hookOwner: PlannedHookOwner
  /** The main file after the pipeline. */
  mainFile: File
  originalFile: File
  pipelineOriginalDoc: Readonly<Document>
  req: PayloadRequest
  signal: AbortSignal
  /** The owner's variants to make. The variants that the rebuild keeps as stored are left out. */
  variantNames: string[]
}): Promise<UploadTransformation[]> {
  const results: UploadTransformation[] = []

  for (const variantName of variantNames) {
    const fieldPath = `variants.${variantName}` as const
    const result = getValidVariantResult({
      result: await ownerTransformer.transformVariant({
        collectionSlug,
        doc,
        options,
        originalSource: createFileSource({ file: originalFile }),
        req,
        signal,
        source: createFileSource({ file: mainFile }),
        variantName,
      }),
      transformerSlug: ownerTransformer.slug,
      variantName,
    })

    if (result.status === 'skip') {
      results.push({ fieldPath })
      continue
    }

    const laterStages = await planVariantStages({
      collectionSlug,
      mimeType: result.file.type,
      ownerTransformer,
      pipelineOriginalDoc,
      req,
    })
    const file = await transformUploadFile({
      claims: laterStages.claims,
      collectionSlug,
      doc,
      file: result.file,
      getOptions: (transformer) => laterStages.options.get(transformer),
      originalDoc: pipelineOriginalDoc,
      originalFile,
      pipeline: laterStages.pipeline,
      req,
    })
    // A later stage can change the file, so the hook's size is kept only for its own file.
    const isHookFile = file === result.file

    results.push({
      fieldPath,
      file,
      height: isHookFile ? result.height : undefined,
      mimeType: file.type,
      width: isHookFile ? result.width : undefined,
    })
  }

  return results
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
