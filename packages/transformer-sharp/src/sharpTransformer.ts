import type { UploadTransformer } from 'payload'

import bundledSharp from 'sharp'

import type { SharpDynamicDefaults, SharpTransformerOptions } from './types.js'

import { canTransformUpload } from './canTransformUpload.js'
import { createHandleRequest } from './handleRequest.js'
import { initSharpTransformer } from './initSharpTransformer.js'
import { parseDynamicResize } from './parseDynamicResize.js'
import { createTransformFile } from './transformFile.js'
import { createTransformVariant } from './transformVariant.js'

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
 * resizing, `true` enables it with defaults.
 */
function resolveSharpDynamicOptions(
  dynamic: SharpTransformerOptions['dynamic'],
): false | SharpDynamicDefaults {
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
  const sharpDependency = options.sharp ?? bundledSharp
  return {
    slug: options.slug ?? 'sharp',
    canTransform: async (args) => {
      if (args.operation === 'upload') {
        // The main file gets only the crop. The sizes use the focal point, and declare it when
        // they are registered in `init`. `crop` belongs to the main file, so
        // Sharp declines every variant run: each variant's owner decides whether its variants get
        // the crop, and a claim on a variant run would make the variant again on a crop change.
        if (args.variantName !== undefined) {
          return false
        }

        return (await canTransformUpload({ args, options }))
          ? { canTransform: true, handledTransformKeys: ['crop'] }
          : false
      }

      // Sharp applies saved transforms at upload time, so it resizes only for the request phase.
      if (!dynamicOptions || args.purpose === 'persisted-default') {
        return false
      }

      const result = parseDynamicResize({
        limits: dynamicDefaults,
        searchParams: args.req.searchParams ?? new URLSearchParams(),
      })

      return result.isRouted
    },
    handleRequest: createHandleRequest({ dynamicDefaults, sharpDependency }),
    init: ({ collection }) => initSharpTransformer({ collection, options }),
    mimeTypes: [...DEFAULT_MIME_TYPES],
    supportsImageSizes: true,
    transformFile: createTransformFile({ options, sharpDependency }),
    transformVariant: createTransformVariant({ options, sharpDependency }),
  }
}
