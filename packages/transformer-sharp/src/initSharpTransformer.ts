import type { UploadTransformer, UploadTransformerRegistration } from 'payload'

import type { SharpTransformerOptions } from './types.js'

import { hasSharpAdjustments } from './canTransformUpload.js'
import { resolveVariantOptions, sizeUsesFocalPoint } from './resolveVariantOptions.js'

const NATIVE_SIZE_OPTIONS = ['admin', 'generateImageName', 'height', 'name', 'variants', 'width']
const OUTPUT_FORMATS = ['avif', 'jpeg', 'png', 'webp']
const SMALLER_IMAGE_POLICIES = ['skip', 'retain', 'enlarge']

export function initSharpTransformer({
  collection,
  options,
}: {
  options: SharpTransformerOptions
} & Parameters<NonNullable<UploadTransformer['init']>>[0]): UploadTransformerRegistration {
  const label = `Collection "${collection.slug}" has an invalid Sharp transformer configuration`
  const { imageSizes = [] } = collection.upload

  if (
    'collections' in options ||
    (typeof options.dynamic === 'object' && options.dynamic && 'collections' in options.dynamic)
  ) {
    throw new Error(
      `${label}: move Sharp processing options and dynamic limits directly onto the collection's sharpTransformer() call. Declare variant dimensions in upload.imageSizes.`,
    )
  }

  if ('crop' in options || 'focalPoint' in options) {
    throw new Error(`${label}: move crop and focalPoint to the collection's upload config.`)
  }

  if (
    options.variants !== undefined &&
    (!options.variants || typeof options.variants !== 'object' || Array.isArray(options.variants))
  ) {
    throw new Error(`${label}: variants must be an object keyed by names from upload.imageSizes.`)
  }

  const sizesByName = new Map(imageSizes.map((size) => [size.name, size]))

  for (const [name, override] of Object.entries(options.variants ?? {})) {
    const size = sizesByName.get(name)
    if (!size) {
      throw new Error(`${label}: variant "${name}" does not match a name in upload.imageSizes.`)
    }

    if (!override || typeof override !== 'object' || Array.isArray(override)) {
      throw new Error(`${label}: variant "${name}" must be an object of Sharp processing options.`)
    }

    const variantLabel = `${label}: variant "${name}"`
    const invalidOptions = NATIVE_SIZE_OPTIONS.filter((key) => key in override)

    if (invalidOptions.length > 0) {
      throw new Error(
        `${variantLabel} cannot set ${invalidOptions.join(', ')}. Declare the size in upload.imageSizes and use the override for Sharp processing options.`,
      )
    }

    const { format, formatOptions, onSmallerImage, quality, withoutEnlargement } = override

    if (format !== undefined && !OUTPUT_FORMATS.includes(format)) {
      throw new Error(
        `${variantLabel} format must be one of ${OUTPUT_FORMATS.join(', ')}. Use formatOptions for other encoders.`,
      )
    }
    if (quality !== undefined && (!Number.isInteger(quality) || quality < 1 || quality > 100)) {
      throw new Error(`${variantLabel} quality must be an integer from 1 to 100.`)
    }
    if (onSmallerImage !== undefined && !SMALLER_IMAGE_POLICIES.includes(onSmallerImage)) {
      throw new Error(
        `${variantLabel} onSmallerImage must be one of ${SMALLER_IMAGE_POLICIES.join(', ')}.`,
      )
    }

    const encodingOptions = formatOptions?.options
    const conflictingOptions = [
      size.fit !== undefined &&
        override.fit !== undefined &&
        'fit in upload.imageSizes and fit in the Sharp override',
      onSmallerImage !== undefined &&
        withoutEnlargement !== undefined &&
        'onSmallerImage and withoutEnlargement',
      format !== undefined &&
        formatOptions?.format !== undefined &&
        'format and formatOptions.format',
      quality !== undefined &&
        encodingOptions &&
        typeof encodingOptions === 'object' &&
        'quality' in encodingOptions &&
        encodingOptions.quality !== undefined &&
        'quality and formatOptions.options.quality',
    ].filter(Boolean)

    if (conflictingOptions.length > 0) {
      throw new Error(
        `${variantLabel} defines ${conflictingOptions.join(', ')}. Set each option in one place.`,
      )
    }
  }

  return {
    hasImageAdjustments: hasSharpAdjustments({ options }),
    variants: imageSizes.map((size) => ({
      name: size.name,
      usesTransformKeys: sizeUsesFocalPoint({
        size: resolveVariantOptions({ size, variants: options.variants }),
      })
        ? ['focalPoint']
        : [],
    })),
  }
}
