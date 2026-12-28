import type { CanTransformArgs } from 'payload'

import { canBuildAtRequest, getVariantOwners } from 'payload/internal'

import type { SharpTransformerOptions } from './types.js'

import { ANIMATED_MIME_TYPES } from './animatedMimeTypes.js'
import { getSavedCrop } from './readSavedTransforms.js'

/** Decide whether Sharp needs to process the main file at upload time. */
export async function canTransformUpload({
  args,
  options,
}: {
  args: CanTransformArgs
  options: SharpTransformerOptions
}): Promise<boolean> {
  const { collectionSlug, doc, mimeType, req } = args
  const upload = req.payload.collections?.[collectionSlug]?.config.upload
  const hasSharpSettings = Boolean(upload?.imageSizes?.length || hasSharpAdjustments({ options }))

  if (!hasSharpSettings && (await isBuiltAtRequestByVariantsOwner({ args }))) {
    return false
  }

  return hasSharpSettings || !!getSavedCrop({ doc }) || ANIMATED_MIME_TYPES.includes(mimeType)
}

export function hasSharpAdjustments({ options }: { options: SharpTransformerOptions }): boolean {
  return Boolean(
    options.constructorOptions ||
    options.formatOptions ||
    options.resizeOptions ||
    options.trimOptions ||
    options.withMetadata,
  )
}

/**
 * Whether an owner of this file's variants with no `transformVariant` builds the file at request
 * time: its request-time stages build it from the original and apply every saved key. An owner
 * that cannot build this file leaves the main file to Sharp.
 */
async function isBuiltAtRequestByVariantsOwner({
  args: { collectionSlug, doc, documentID, mimeType, req },
}: {
  args: CanTransformArgs
}): Promise<boolean> {
  const upload = req.payload.collections?.[collectionSlug]?.config.upload
  const transformers = upload?.transformers ?? []
  const requestTimeOwners = getVariantOwners({ mimeType, upload: upload || undefined }).filter(
    ({ slug }) =>
      typeof transformers.find((transformer) => transformer.slug === slug)?.transformVariant !==
      'function',
  )

  for (const { slug } of requestTimeOwners) {
    if (
      await canBuildAtRequest({
        collectionSlug,
        documentID,
        mimeType,
        pipelineDoc: doc,
        pipelineOriginalDoc: doc,
        req,
        requiredTransformerSlug: slug,
      })
    ) {
      return true
    }
  }

  return false
}
