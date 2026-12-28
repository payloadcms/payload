import type { CanTransformArgs } from 'payload'

import { canBuildAtRequest, getVariantOwners } from 'payload/internal'

import type { SharpOwnership } from './sharpOwnership.js'
import type { SharpCollectionConfig } from './types.js'

import { ANIMATED_MIME_TYPES } from './animatedMimeTypes.js'
import { getSavedCrop } from './readSavedTransforms.js'
import { ownsCollection } from './sharpOwnership.js'

/**
 * Whether this Sharp instance runs on an upload. Several instances can be registered, and only
 * one may run, or two would claim the crop:
 * 1. It owns the collection (see `ownsCollection`).
 * 2. As the fallback, it steps aside when another transformer builds this file's variants at
 *    request time. That owner builds the main file too, and the two must match.
 * 3. It has work to do. Otherwise it declines, so it never causes a client-upload download.
 */
export async function canTransformUpload({
  args,
  collections,
  ownership,
}: {
  args: CanTransformArgs
  collections: Partial<Record<string, SharpCollectionConfig>>
  ownership: SharpOwnership
}): Promise<boolean> {
  const { collectionSlug, doc, mimeType } = args

  if (!ownsCollection({ collections, collectionSlug, ownership })) {
    return false
  }

  const collectionUpload = collections[collectionSlug]

  if (!collectionUpload && (await isBuiltAtRequestByVariantsOwner({ args }))) {
    return false
  }

  return hasWorkToDo({ collectionUpload: collectionUpload ?? {}, doc, mimeType })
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
  const transformers = req.payload.config.upload?.transformers ?? []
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

function hasWorkToDo({
  collectionUpload,
  doc,
  mimeType,
}: {
  collectionUpload: SharpCollectionConfig
  doc: CanTransformArgs['doc']
  mimeType: string
}): boolean {
  return Boolean(
    getSavedCrop({ doc }) ||
    collectionUpload.resizeOptions ||
    collectionUpload.formatOptions ||
    collectionUpload.trimOptions ||
    collectionUpload.constructorOptions ||
    collectionUpload.variants?.length ||
    ANIMATED_MIME_TYPES.includes(mimeType),
  )
}
