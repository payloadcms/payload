import type { Config, UploadTransformer } from 'payload'

import bundledSharp from 'sharp'

import type { SharpOwnership } from './sharpOwnership.js'
import type { SharpDynamicDefaults, SharpDynamicOptions, SharpTransformerOptions } from './types.js'

import { canTransformUpload } from './canTransformUpload.js'
import { createHandleRequest } from './handleRequest.js'
import { initSharpCollections } from './initSharpCollections.js'
import { parseDynamicResize } from './parseDynamicResize.js'
import {
  getSharpInstanceCollections,
  getSharpOwnership,
  isSameSharpInstance,
  markSharpInstance,
} from './sharpOwnership.js'
import { createTransformFile } from './transformFile.js'
import { createTransformVariant } from './transformVariant.js'
import { DEFAULT_MAX_INPUT_PIXELS } from './types.js'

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
 * Payload's official Sharp-based file transformer. At upload, its `transformFile` stage crops and
 * adjusts the main file, and its `transformVariant` makes each size. With `dynamic`, it also
 * resizes at request time.
 */
export function sharpTransformer(options: SharpTransformerOptions = {}): UploadTransformer {
  const dynamicOptions = resolveSharpDynamicOptions(options.dynamic)
  const dynamicDefaults = resolveSharpDynamicDefaults(dynamicOptions || undefined)
  const maxInputPixels = options.maxInputPixels ?? DEFAULT_MAX_INPUT_PIXELS
  const sharpDependency = options.sharp ?? bundledSharp
  const collections = options.collections ?? {}
  // Before `init`, the instance acts as the only one.
  let ownership: SharpOwnership = {
    isFallbackInstance: true,
    listedCollectionSlugs: new Set(Object.keys(collections)),
  }

  const transformer: UploadTransformer = {
    slug: options.slug ?? 'sharp',
    canTransform: async (args) => {
      if (args.operation === 'upload') {
        // The main file gets only the crop. The sizes use the focal point, and declare it when
        // they are registered (see `initSharpCollections`). `crop` belongs to the main file, so
        // Sharp declines every variant run: each variant's owner decides whether its variants get
        // the crop, and a claim on a variant run would make the variant again on a crop change.
        if (args.variantName !== undefined) {
          return false
        }

        return (await canTransformUpload({ args, collections, ownership }))
          ? { canTransform: true, handledTransformKeys: ['crop'] }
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
    handleRequest: createHandleRequest({
      collections,
      dynamicDefaults,
      maxInputPixels,
      sharpDependency,
    }),
    init: (config) => {
      assertDynamicCollectionsExist({ config, dynamicOptions })
      assertCollectionsOwnedOnce({ collections, config, transformer })
      ownership = getSharpOwnership({ config, transformer })

      return initSharpCollections({ collections, config, transformerSlug: transformer.slug })
    },
    mimeTypes: DEFAULT_MIME_TYPES,
    transformFile: createTransformFile({ collections, maxInputPixels, sharpDependency }),
    transformVariant: createTransformVariant({ collections, maxInputPixels, sharpDependency }),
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
        isSameSharpInstance({ candidate, transformer }) ||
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
