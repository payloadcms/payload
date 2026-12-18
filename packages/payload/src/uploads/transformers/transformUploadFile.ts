import { isDeepStrictEqual } from 'node:util'

import type { Document, PayloadRequest } from '../../types/index.js'
import type { FileSource, UploadTransformer } from './types.js'

import { TransformerContractError } from '../../errors/TransformerContractError.js'
import { ValidationError } from '../../errors/ValidationError.js'
import { deepCopyObject } from '../../utilities/deepCopyObject.js'
import { getChangedTransformKeys } from '../transformState/getChangedTransformKeys.js'
import { isClaimRequired } from '../transformState/transformKeyClaims.js'
import { getNonJSONValueError } from '../transformState/transformStateInput.js'
import { getTransformStateError } from '../transformState/validateTransformState.js'
import { createFileSource } from './createFileSource.js'
import { getCollectionTransformers } from './getCollectionTransformers.js'

/**
 * Runs one file through every eligible `transformFile` stage in declaration order: once for the
 * main file, and once for each variant that a hook owner made (see runVariantHooks.ts). Retains
 * only the current file — never a history array — so passing the same `File` through unchanged
 * never copies its buffer.
 *
 * Each stage gets the same `doc` and changes it in place, so later stages and the caller see
 * earlier `_transforms` changes. A stage that changes any other field, changes a `_transforms` key
 * that another stage claims, or writes a `_transforms` value that is not valid, stops the pipeline
 * with a `TransformerContractError`. On the main file, a stage that returns `complete` before a
 * stage that applies a saved key fails with a `ValidationError`. Returns the output file.
 */
export async function transformUploadFile({
  claims,
  collectionSlug,
  doc,
  file,
  getOptions,
  originalDoc,
  originalSource,
  pipeline,
  req,
  variantName,
}: {
  /** The `_transforms` keys each stage that runs claims. */
  claims: ReadonlyMap<UploadTransformer, string[]>
  collectionSlug: string
  doc: Document
  file: File
  /** The `options` a stage gets. */
  getOptions: (transformer: UploadTransformer) => unknown
  originalDoc: Readonly<Document>
  /** The incoming file, before any stage ran. */
  originalSource: FileSource
  pipeline: UploadTransformer[]
  req: PayloadRequest
  /** The variant this file is, when a hook owner made it. `undefined` for the main file. */
  variantName?: string
}): Promise<File> {
  let currentFile = file

  for (const [index, transformer] of pipeline.entries()) {
    if (typeof transformer.transformFile !== 'function') {
      continue
    }

    const transformsBeforeStage = deepCopyObject(doc._transforms)

    const result = await transformer.transformFile({
      collectionSlug,
      doc,
      file: currentFile,
      options: getOptions(transformer),
      originalDoc,
      originalSource,
      req,
      source: createFileSource({ file: currentFile }),
      variantName,
    })

    assertOnlyTransformsChanged({ doc, originalDoc, transformerSlug: transformer.slug })
    assertNoChangeToOtherClaims({
      claims,
      next: doc._transforms,
      previous: transformsBeforeStage,
      transformer,
    })
    assertValidTransformsChange({
      next: doc._transforms,
      previous: transformsBeforeStage,
      transformers: getCollectionTransformers({ collectionSlug, req }),
      transformerSlug: transformer.slug,
    })

    if (result.file) {
      currentFile = result.file
    }

    if (result.status === 'complete') {
      if (variantName === undefined) {
        assertNoSkippedClaims({
          claims,
          collectionSlug,
          completedTransformer: transformer,
          req,
          skippedTransformers: pipeline.slice(index + 1),
          transforms: doc._transforms,
        })
      }

      return currentFile
    }
  }

  return currentFile
}

/**
 * Planning counted the claims of every stage, so a saved key that a skipped stage claims would be
 * saved although the file does not apply it. For example, a saved crop with an uncropped file.
 *
 * Only the main file is checked. Planning checks the saved keys against the main-file stages only,
 * and a variant's owner decides whether main-file keys apply to its variants. So a stage that
 * skips the rest of a variant's stages leaves no saved key unapplied.
 */
function assertNoSkippedClaims({
  claims,
  collectionSlug,
  completedTransformer,
  req,
  skippedTransformers,
  transforms,
}: {
  claims: ReadonlyMap<UploadTransformer, string[]>
  collectionSlug: string
  completedTransformer: UploadTransformer
  req: PayloadRequest
  /** The stages after the one that returned `complete`, which do not run. */
  skippedTransformers: UploadTransformer[]
  transforms: null | Record<string, unknown> | undefined
}): void {
  const errors = skippedTransformers.flatMap((skippedTransformer) =>
    (claims.get(skippedTransformer) ?? [])
      .filter((key) => isClaimRequired(key) && transforms?.[key] != null)
      .map((key) => ({
        message: req.t('upload:transformKeySkippedByCompleteStage', {
          completedTransformer: completedTransformer.slug,
          skippedTransformer: skippedTransformer.slug,
        }),
        path: `_transforms.${key}`,
      })),
  )

  if (errors.length > 0) {
    throw new ValidationError({ collection: collectionSlug, errors, req }, req.t)
  }
}

/**
 * Core writes the upload fields from the output file, and the other fields belong to the
 * operation's data, so a transformer may only change `_transforms`.
 */
function assertOnlyTransformsChanged({
  doc,
  originalDoc,
  transformerSlug,
}: {
  doc: Document
  originalDoc: Readonly<Document>
  transformerSlug: string
}): void {
  const { _transforms: _docTransforms, ...docFields } = doc
  const { _transforms: _originalTransforms, ...originalFields } = originalDoc

  if (!isDeepStrictEqual(docFields, originalFields)) {
    throw new TransformerContractError(
      `The "${transformerSlug}" transformer changed a document field other than _transforms.`,
    )
  }
}

/**
 * A stage may not change a `_transforms` key that another stage claims. The claiming stage may
 * have run already, or a variant may have been made with the old value. The saved value would
 * then not match the files.
 *
 * Rejecting is the simple choice for now. To allow it later, core would read `_transforms` again
 * after each stage and give the new value to the claiming stage.
 */
function assertNoChangeToOtherClaims({
  claims,
  next,
  previous,
  transformer,
}: {
  claims: ReadonlyMap<UploadTransformer, string[]>
  next: Document['_transforms']
  previous: Document['_transforms']
  transformer: UploadTransformer
}): void {
  for (const key of getChangedTransformKeys({ next, previous })) {
    for (const [claimer, claimedKeys] of claims) {
      if (claimer !== transformer && claimedKeys.includes(key)) {
        throw new TransformerContractError(
          `The "${transformer.slug}" transformer changed _transforms.${key}, which the "${claimer.slug}" transformer applies.`,
        )
      }
    }
  }
}

/**
 * Draft saves skip field validation, and the JSON copy that checks submitted values runs before
 * the stages. So a value that a stage writes is checked here. Values the stage did not change were
 * already checked, and an error for them must not name the stage.
 */
function assertValidTransformsChange({
  next,
  previous,
  transformers,
  transformerSlug,
}: {
  next: unknown
  previous: unknown
  /** Every configured transformer, for the declared keys in the schema. */
  transformers: readonly UploadTransformer[]
  transformerSlug: string
}): void {
  if (isDeepStrictEqual(next, previous)) {
    return
  }

  const error =
    getNonJSONValueError({ value: next }) ?? getTransformStateError({ transformers, value: next })

  if (error) {
    throw new TransformerContractError(
      `The "${transformerSlug}" transformer wrote an invalid _transforms value. ${error.message}`,
    )
  }
}
