import type { Config, TransformFileArgs, TransformFileResult, UploadTransformer } from 'payload'
import type { TransformerWithInternalBridge } from 'payload/internal'

import { uploadTransformerInternal } from 'payload/internal'
import bundledSharp from 'sharp'

import type { SharpOwnership } from './sharpOwnership.js'
import type { SharpDynamicDefaults, SharpDynamicOptions, SharpTransformerOptions } from './types.js'

import { canTransformUpload } from './canTransformUpload.js'
import { createTransformUpload } from './createTransformUpload.js'
import { createHandleRequest } from './handleRequest.js'
import { initSharpCollections } from './initSharpCollections.js'
import { parseDynamicResize } from './parseDynamicResize.js'
import {
  getSharpInstanceCollections,
  getSharpOwnership,
  markSharpInstance,
} from './sharpOwnership.js'
import { createTransformFile } from './transformFile.js'

const DEFAULT_MIME_TYPES = [
  'image/jpeg',
  'image/png',
  'image/gif',
  'image/webp',
  'image/tiff',
  'image/avif',
]

export function resolveSharpDynamicDefaults(
  overrides?: SharpDynamicDefaults,
): Required<SharpDynamicDefaults> {
  return {
    fit: overrides?.fit ?? 'cover',
    maxHeight: overrides?.maxHeight ?? 4096,
    maxPixels: overrides?.maxPixels ?? 16_777_216,
    maxWidth: overrides?.maxWidth ?? 4096,
    position: overrides?.position ?? 'center',
    withoutEnlargement: overrides?.withoutEnlargement ?? false,
  }
}

/**
 * Normalizes the `dynamic` option: `false`/omitted disables request-time
 * resizing, `true` enables it with defaults for every upload collection.
 */
function resolveSharpDynamicOptions(
  dynamic: SharpTransformerOptions['dynamic'],
): false | SharpDynamicOptions {
  if (!dynamic) {
    return false
  }

  return dynamic === true ? {} : dynamic
}

/**
 * Payload's official Sharp-based file transformer: upload-time image processing,
 * plus opt-in (`dynamic`) request-time width/height/`withoutEnlargement` resizing.
 */
export function sharpTransformer(
  options: SharpTransformerOptions = {},
): TransformerWithInternalBridge & UploadTransformer {
  const dynamicOptions = resolveSharpDynamicOptions(options.dynamic)
  const dynamicDefaults = resolveSharpDynamicDefaults(dynamicOptions || undefined)
  const sharpDependency = options.sharp ?? bundledSharp
  const collections = options.collections ?? {}
  const handlesCollection = ({ collectionSlug }: { collectionSlug: string }) =>
    Boolean(collections[collectionSlug])
  // Before `init`, the instance acts as the only one.
  let ownership: SharpOwnership = {
    isFallbackInstance: true,
    listedCollectionSlugs: new Set(Object.keys(collections)),
  }

  const transformer: TransformerWithInternalBridge & UploadTransformer = {
    slug: options.slug ?? 'sharp',
    canTransform: (args) => {
      if (args.operation === 'upload') {
        return canTransformUpload({ args, collections, ownership })
          ? { canTransform: true, handledTransformKeys: ['crop', 'focalPoint'] }
          : false
      }

      // Sharp applies saved transforms at upload time, so it resizes only for the request phase.
      if (
        !dynamicOptions ||
        args.purpose === 'persisted-default' ||
        (dynamicOptions.collections && !dynamicOptions.collections.includes(args.collectionSlug))
      ) {
        return false
      }

      const result = parseDynamicResize({
        limits: dynamicDefaults,
        searchParams: args.req.searchParams ?? new URLSearchParams(),
      })

      return result.isRouted
    },
    handleRequest: createHandleRequest({ dynamicDefaults, sharpDependency }),
    init: (config) => {
      assertDynamicCollectionsExist({ config, dynamicOptions })
      assertCollectionsOwnedOnce({ collections, config, transformer })
      ownership = getSharpOwnership({ config, transformer })

      return initSharpCollections({ collections, config, transformerSlug: transformer.slug })
    },
    mimeTypes: DEFAULT_MIME_TYPES,
    [uploadTransformerInternal]: {
      handlesCollection,
      transformUpload: createTransformUpload({ collections, sharpDependency }),
    },
    // `options` here is always what this transformer computed via `transformUpload`'s
    // `transform` callback; the public contract's `unknown` just reflects that core never inspects it.
    transformFile: createTransformFile({ sharpDependency }) as (
      args: TransformFileArgs,
    ) => Promise<TransformFileResult>,
  }

  return markSharpInstance({ collections, transformer })
}

/**
 * A collection's upload settings must live on one Sharp instance. Only one instance runs on an
 * upload, so settings split across instances would lose all but one of them.
 */
function assertCollectionsOwnedOnce({
  collections,
  config,
  transformer,
}: {
  collections: NonNullable<SharpTransformerOptions['collections']>
  config: Config
  transformer: UploadTransformer
}): void {
  for (const [collectionSlug, collectionConfig] of Object.entries(collections)) {
    if (!collectionConfig) {
      continue
    }

    const owners = (config.upload?.transformers ?? []).filter(
      (candidate) =>
        candidate === transformer ||
        Boolean(getSharpInstanceCollections({ transformer: candidate })?.[collectionSlug]),
    )

    if (owners.length > 1) {
      throw new Error(
        `Invalid \`sharpTransformer({ collections })\` configuration: collection "${collectionSlug}" has upload settings on more than one Sharp transformer: ${owners.map((owner) => `"${owner.slug}"`).join(', ')}. Configure each collection on exactly one instance.`,
      )
    }
  }
}

function assertDynamicCollectionsExist({
  config,
  dynamicOptions,
}: {
  config: Config
  dynamicOptions: false | SharpDynamicOptions
}): void {
  if (!dynamicOptions || !dynamicOptions.collections) {
    return
  }

  const invalidSlugs = dynamicOptions.collections.filter(
    (slug) =>
      !config.collections?.some((collection) => collection.slug === slug && collection.upload),
  )

  if (invalidSlugs.length > 0) {
    throw new Error(
      `Invalid \`sharpTransformer({ dynamic: { collections } })\` configuration: not an upload-enabled collection: ${invalidSlugs.map((slug) => `"${slug}"`).join(', ')}.`,
    )
  }
}
