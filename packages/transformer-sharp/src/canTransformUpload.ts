import type { CanTransformArgs, PayloadRequest } from 'payload'

import { getVariantOwners } from 'payload/internal'

import type { SharpOwnership } from './sharpOwnership.js'
import type { SharpCollectionConfig } from './types.js'

import { ANIMATED_MIME_TYPES } from './animatedMimeTypes.js'
import { getSavedCrop } from './readSavedTransforms.js'
import { ownsCollection } from './sharpOwnership.js'

/**
 * Whether this Sharp instance runs on an upload. Several instances can be registered, and only
 * one may run, or two would claim the crop:
 * 1. It owns the collection (see `ownsCollection`).
 * 2. As the fallback, it steps aside when another transformer builds this MIME type's variants at
 *    request time. That owner builds the main file too, and the two must match.
 * 3. It has work to do. Otherwise it declines, so it never causes a client-upload download.
 */
export function canTransformUpload({
  args: { collectionSlug, doc, mimeType, req },
  collections,
  ownership,
}: {
  args: CanTransformArgs
  collections: Partial<Record<string, SharpCollectionConfig>>
  ownership: SharpOwnership
}): boolean {
  if (!ownsCollection({ collections, collectionSlug, ownership })) {
    return false
  }

  const collectionUpload = collections[collectionSlug]

  if (!collectionUpload && hasRequestTimeVariantsOwner({ collectionSlug, mimeType, req })) {
    return false
  }

  return hasWorkToDo({ collectionUpload: collectionUpload ?? {}, doc, mimeType })
}

/** An owner of this MIME type's variants with no `transformVariant` builds them at request time. */
function hasRequestTimeVariantsOwner({
  collectionSlug,
  mimeType,
  req,
}: {
  collectionSlug: string
  mimeType: string
  req: PayloadRequest
}): boolean {
  const upload = req.payload.collections?.[collectionSlug]?.config.upload
  const transformers = req.payload.config.upload?.transformers ?? []

  return getVariantOwners({ mimeType, upload: upload || undefined }).some(
    ({ slug }) =>
      typeof transformers.find((transformer) => transformer.slug === slug)?.transformVariant !==
      'function',
  )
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
