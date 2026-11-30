import type { Config, UploadTransformer } from 'payload'

import type { SharpCollectionConfig } from './types.js'

type SharpCollections = Partial<Record<string, SharpCollectionConfig>>

/**
 * Marks a `sharpTransformer` instance and holds its `collections`, so the instances can find each
 * other in `init`. `Symbol.for`, so two copies of the package still see each other.
 */
export const sharpInstanceCollections = Symbol.for('payload.transformerSharp.collections')

export type SharpOwnership = {
  /** The first `sharpTransformer` in `upload.transformers`. It runs on collections no instance lists. */
  isFallbackInstance: boolean
  /** Every collection that some `sharpTransformer` lists in its `collections`. */
  listedCollectionSlugs: ReadonlySet<string>
}

/**
 * Puts the marker on the instance. It is enumerable, so a copy made with spread or
 * `Object.assign` keeps it. It is a symbol key, so `Object.keys` and JSON still leave it out.
 */
export function markSharpInstance<T extends UploadTransformer>({
  collections,
  transformer,
}: {
  collections: SharpCollections
  transformer: T
}): T {
  Object.defineProperty(transformer, sharpInstanceCollections, {
    enumerable: true,
    value: collections,
  })
  return transformer
}

/** The `collections` of a `sharpTransformer` instance, or `undefined` for another transformer. */
export function getSharpInstanceCollections({
  transformer,
}: {
  transformer: UploadTransformer
}): SharpCollections | undefined {
  return (transformer as { [sharpInstanceCollections]?: SharpCollections })[
    sharpInstanceCollections
  ]
}

/**
 * Whether `candidate` is this Sharp instance or a copy of it. A plugin can replace each transformer
 * in `upload.transformers` with a copy. The copy keeps the marker, whose value is the instance's
 * own `collections` object, so the markers are compared and not the objects.
 */
export function isSameSharpInstance({
  candidate,
  transformer,
}: {
  candidate: undefined | UploadTransformer
  transformer: UploadTransformer
}): boolean {
  const collections = getSharpInstanceCollections({ transformer })

  if (!candidate || !collections) {
    return false
  }

  return getSharpInstanceCollections({ transformer: candidate }) === collections
}

/** Where this instance stands among the `sharpTransformer` instances of the config. */
export function getSharpOwnership({
  config,
  transformer,
}: {
  config: Config
  transformer: UploadTransformer
}): SharpOwnership {
  const instances = (config.upload?.transformers ?? []).filter((candidate) =>
    Boolean(getSharpInstanceCollections({ transformer: candidate })),
  )
  const listedCollectionSlugs = new Set(
    instances.flatMap((instance) =>
      Object.entries(getSharpInstanceCollections({ transformer: instance }) ?? {})
        .filter(([, collectionConfig]) => Boolean(collectionConfig))
        .map(([collectionSlug]) => collectionSlug),
    ),
  )

  return {
    isFallbackInstance: isSameSharpInstance({ candidate: instances[0], transformer }),
    listedCollectionSlugs,
  }
}

/** Rule 1: the instance lists the collection, or it is the fallback and no instance lists it. */
export function ownsCollection({
  collections,
  collectionSlug,
  ownership,
}: {
  collections: SharpCollections
  collectionSlug: string
  ownership: SharpOwnership
}): boolean {
  return (
    Boolean(collections[collectionSlug]) ||
    (ownership.isFallbackInstance && !ownership.listedCollectionSlugs.has(collectionSlug))
  )
}
