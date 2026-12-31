import { openAsBlob } from 'node:fs'

import type { Document, PayloadRequest } from '../../types/index.js'
import type { FileSource } from '../transformers/types.js'
import type { UploadStages } from './plan/planUploadStages.js'
import type { VariantResult } from './variantResult.js'

import { deepCopyObject } from '../../utilities/deepCopyObject.js'
import { deepFreeze } from '../../utilities/deepFreeze.js'
import { createFileSource } from '../transformers/createFileSource.js'
import { transformUploadFile } from '../transformers/transformUploadFile.js'
import { setUploadFilePath } from '../transformers/uploadFilePath.js'
import { assertTransformKeysCovered } from '../transformState/planUpload.js'
import { runVariantHooks } from './runVariantHooks.js'

export type UploadTransformerOutput = {
  /** The owners whose `transformVariant` made this upload's variants. */
  hookOwnerSlugs: string[]
  /** The hook variants whose stored entries stay. Their hooks did not run. */
  keptVariantNames: string[]
  /**
   * The incoming file, as the stages received it. Unset when the hook owners read a client upload
   * by byte ranges. Always set when `transformedMainFile` is set.
   */
  originalFile?: File
  /** The variants that the hook owners made or skipped. */
  sizeResults: VariantResult[]
  /** The main file that the stages returned, when it is not the incoming file. */
  transformedMainFile?: File
  /** The final `_transforms` of the transformer `doc`, after every stage ran. */
  transforms: Document['_transforms']
}

/**
 * Runs the upload stages once on the incoming file, for the main file. Then each planned hook
 * owner makes its variants, except the ones that the plan keeps as stored, and the stages planned
 * for each variant's file finish it.
 *
 * The stages can change `pipelineDoc._transforms`. Only the main-file run's changes are kept: the
 * variant runs share a read-only copy of its result.
 */
export async function runUploadTransformers({
  collectionSlug,
  file,
  pipelineDoc,
  pipelineOriginalDoc,
  req,
  stages: { hookOwners, keptVariantNames, pipeline, plan },
}: {
  collectionSlug: string
  /** The incoming file, with its whole contents. */
  file: NonNullable<PayloadRequest['file']>
  pipelineDoc: Document
  pipelineOriginalDoc: Readonly<Document>
  req: PayloadRequest
  stages: Pick<UploadStages, 'hookOwners' | 'keptVariantNames' | 'pipeline' | 'plan'>
}): Promise<UploadTransformerOutput> {
  const originalFile = await toWebFile({ file })
  const originalSource = createFileSource({ file: originalFile })
  const mainFile = await transformUploadFile({
    claims: plan.claims,
    collectionSlug,
    doc: pipelineDoc,
    file: originalFile,
    getOptions: (transformer) => plan.options.get(transformer),
    originalDoc: pipelineOriginalDoc,
    originalSource,
    pipeline,
    req,
  })
  const sizeResults =
    hookOwners.length > 0
      ? await runHookOwners({
          collectionSlug,
          originalSource,
          pipelineDoc,
          pipelineOriginalDoc,
          req,
          source: mainFile === originalFile ? originalSource : createFileSource({ file: mainFile }),
          stages: { hookOwners, keptVariantNames },
        })
      : []

  // Planning checked `_transforms` before the stages ran. A stage can add or change a key, so
  // check the final value too, or a key nobody applies would be saved.
  assertTransformKeysCovered({ collectionSlug, pipelineDoc, plan, req })

  return {
    hookOwnerSlugs: hookOwners.map(({ owner }) => owner.slug),
    keptVariantNames,
    originalFile,
    sizeResults,
    transformedMainFile: mainFile !== originalFile ? mainFile : undefined,
    transforms: pipelineDoc._transforms,
  }
}

/**
 * Runs only the planned hook owners on a source, with no main-file stage. Used for a client upload
 * that the owners read by byte ranges from storage, so the main file and the original are the
 * stored object.
 */
export async function runHookOwnersOnSource({
  collectionSlug,
  fileSource,
  pipelineDoc,
  pipelineOriginalDoc,
  req,
  stages,
}: {
  collectionSlug: string
  fileSource: FileSource
  pipelineDoc: Document
  pipelineOriginalDoc: Readonly<Document>
  req: PayloadRequest
  stages: Pick<UploadStages, 'hookOwners' | 'keptVariantNames' | 'plan'>
}): Promise<UploadTransformerOutput> {
  const sizeResults = await runHookOwners({
    collectionSlug,
    originalSource: fileSource,
    pipelineDoc,
    pipelineOriginalDoc,
    req,
    source: fileSource,
    stages,
  })

  assertTransformKeysCovered({ collectionSlug, pipelineDoc, plan: stages.plan, req })

  return {
    hookOwnerSlugs: stages.hookOwners.map(({ owner }) => owner.slug),
    keptVariantNames: stages.keptVariantNames,
    sizeResults,
    transforms: pipelineDoc._transforms,
  }
}

/**
 * Each planned hook owner makes its variants from the main file, except the ones that the plan
 * keeps as stored.
 */
async function runHookOwners({
  collectionSlug,
  originalSource,
  pipelineDoc,
  pipelineOriginalDoc,
  req,
  source,
  stages: { hookOwners, keptVariantNames },
}: {
  collectionSlug: string
  originalSource: FileSource
  pipelineDoc: Document
  pipelineOriginalDoc: Readonly<Document>
  req: PayloadRequest
  /** The main file after the pipeline. */
  source: FileSource
  stages: Pick<UploadStages, 'hookOwners' | 'keptVariantNames'>
}): Promise<VariantResult[]> {
  // Variants share a read-only copy of the main file's result.
  const variantDoc = deepFreeze(deepCopyObject(pipelineDoc))
  // A request with no signal, such as a Local API call without one, gets a signal that is
  // never aborted.
  const signal = req.signal ?? new AbortController().signal
  const sizeResults: VariantResult[] = []

  for (const hookOwner of hookOwners) {
    sizeResults.push(
      ...(await runVariantHooks({
        collectionSlug,
        doc: variantDoc,
        hookOwner,
        originalSource,
        pipelineOriginalDoc,
        req,
        signal,
        source,
        variantNames: hookOwner.owner.variantNames.filter(
          (variantName) => !keptVariantNames.includes(variantName),
        ),
      })),
    )
  }

  return sizeResults
}

/** The upload as a web `File`. A temp file is read lazily, and its path is kept for Sharp. */
async function toWebFile({ file }: { file: NonNullable<PayloadRequest['file']> }): Promise<File> {
  const fileContents = file.tempFilePath ? await openAsBlob(file.tempFilePath) : file.data
  const webFile = new File([fileContents], file.name, { type: file.mimetype })

  return file.tempFilePath ? setUploadFilePath(webFile, file.tempFilePath) : webFile
}
