import type { UploadTransformer } from './transformers/types.js'
import type { SanitizedUploadConfig, UploadVariantRegistration, VariantsOwner } from './types.js'

import { mimePatternsOverlap } from './mimePatternsOverlap.js'

const RESERVED_VARIANT_NAMES = [
  'filename',
  'mimeType',
  'filesize',
  'width',
  'height',
  'url',
  'thumbnailURL',
  'variants',
  'focalX',
  'focalY',
]

/** Add one owner's variants to the collection's upload config without changing its input. */
export function registerUploadVariants({
  collectionSlug,
  transformer,
  upload,
  variants,
}: {
  collectionSlug: string
  transformer: UploadTransformer
  upload: Partial<SanitizedUploadConfig>
  variants: UploadVariantRegistration[]
}): Partial<SanitizedUploadConfig> {
  if (variants.length === 0) {
    return upload
  }

  const errors: string[] = []
  const nativeSizes = new Map(upload.imageSizes?.map((size) => [size.name, size]))
  const seenNames = new Set<string>()
  const label = `collections."${collectionSlug}".variants`

  const resolvedVariants = variants.map((variant) => {
    const nameError = getUploadVariantNameError({ name: variant.name, label, seenNames })
    if (nameError) {
      errors.push(nameError)
    }

    if (
      variant.usesTransformKeys !== undefined &&
      !isListOfNonEmptyStrings(variant.usesTransformKeys)
    ) {
      errors.push(
        `${label}."${variant.name}".usesTransformKeys must be an array of non-empty strings.`,
      )
    }

    const nativeSize = nativeSizes.get(variant.name)

    if (!nativeSize) {
      return variant
    }

    if (
      variant.admin !== undefined &&
      !areSameAdminOptions({ a: variant.admin, b: nativeSize.admin })
    ) {
      errors.push(
        `${label}."${variant.name}" has conflicting \`admin\` options. Use the collection's \`upload.imageSizes\` to configure this native size.`,
      )
    }

    if (
      variant.generateImageName !== undefined &&
      variant.generateImageName !== nativeSize.generateImageName
    ) {
      errors.push(
        `${label}."${variant.name}" has a conflicting \`generateImageName\`. Use the collection's \`upload.imageSizes\` to configure this native size.`,
      )
    }

    return {
      ...variant,
      admin: nativeSize.admin,
      generateImageName: nativeSize.generateImageName,
    }
  })

  errors.push(
    ...getOwnerErrors({
      collectionSlug,
      existingUpload: upload,
      transformer,
      variants: resolvedVariants,
    }),
  )

  if (errors.length > 0) {
    throw new Error(
      `Invalid upload variants from transformer "${transformer.slug}":\n${errors.join('\n')}`,
    )
  }

  const existingNames = new Set((upload.variants ?? []).map(({ name }) => name))
  const variantTransformKeys = Object.fromEntries(
    resolvedVariants.flatMap(({ name, usesTransformKeys }) =>
      usesTransformKeys ? [[name, [...usesTransformKeys]]] : [],
    ),
  )
  const owner: VariantsOwner = {
    slug: transformer.slug,
    mimeTypes: transformer.mimeTypes,
    variantNames: resolvedVariants.map(({ name }) => name),
    ...(Object.keys(variantTransformKeys).length > 0 ? { variantTransformKeys } : {}),
  }

  return {
    ...upload,
    variantOwners: [...(upload.variantOwners ?? []), owner],
    variants: [
      ...(upload.variants ?? []),
      ...resolvedVariants
        .filter(({ name }) => !existingNames.has(name))
        .map(({ name, admin, generateImageName }) => ({ name, admin, generateImageName })),
    ],
  }
}

export function getUploadVariantNameError({
  name,
  label,
  seenNames,
}: {
  label: string
  name: unknown
  seenNames: Set<string>
}): string | undefined {
  if (typeof name !== 'string' || name.trim().length === 0) {
    return `${label} has an entry missing a valid \`name\`.`
  }

  if (seenNames.has(name)) {
    return `${label} has a duplicate size name: "${name}".`
  }
  seenNames.add(name)

  if (/[/\\]|\.\./.test(name)) {
    return `${label} uses name "${name}", which contains a path separator or "..". Size names are part of file names.`
  }

  if (RESERVED_VARIANT_NAMES.includes(name)) {
    return `${label} uses reserved name "${name}", which collides with a built-in upload field. Choose a different name.`
  }
}

/** The errors for a new owner that joins the owners already on a collection. */
function getOwnerErrors({
  collectionSlug,
  existingUpload,
  transformer,
  variants,
}: {
  collectionSlug: string
  existingUpload: Partial<SanitizedUploadConfig>
  transformer: UploadTransformer
  variants: UploadVariantRegistration[]
}): string[] {
  const errors: string[] = []

  for (const owner of existingUpload.variantOwners ?? []) {
    if (owner.slug === transformer.slug) {
      errors.push(
        `collections."${collectionSlug}": "${transformer.slug}" already registered variants on "${collectionSlug}".`,
      )
      continue
    }

    const sharedPattern = getSharedPattern({ a: transformer.mimeTypes, b: owner.mimeTypes })

    for (const variant of variants) {
      if (!owner.variantNames.includes(variant.name)) {
        continue
      }

      if (sharedPattern) {
        errors.push(
          `collections."${collectionSlug}".variants."${variant.name}": "${transformer.slug}" and "${owner.slug}" both make it for "${sharedPattern}". A variant name can have only one owner for each MIME type.`,
        )
      }

      const existing = existingUpload.variants?.find(({ name }) => name === variant.name)

      if (
        existing &&
        (!areSameAdminOptions({ a: existing.admin, b: variant.admin }) ||
          existing.generateImageName !== variant.generateImageName)
      ) {
        errors.push(
          `collections."${collectionSlug}".variants."${variant.name}" has different \`admin\` or \`generateImageName\` options in "${owner.slug}" and "${transformer.slug}". Give the shared name the same options.`,
        )
      }
    }
  }

  return errors
}

/**
 * Whether two `admin` options are the same, whatever the order of their keys. A missing value and
 * an empty object are the same, as are a key set to `undefined` and a missing key.
 */
function areSameAdminOptions({ a, b }: { a: unknown; b: unknown }): boolean {
  const isAObject = isPlainObject(a)
  const isBObject = isPlainObject(b)

  if (!isAObject && !isBObject) {
    return a === b
  }

  if ((!isAObject && a !== undefined) || (!isBObject && b !== undefined)) {
    return false
  }

  const aObject = isAObject ? a : {}
  const bObject = isBObject ? b : {}
  const keys = new Set([...Object.keys(aObject), ...Object.keys(bObject)])

  return [...keys].every((key) => areSameAdminOptions({ a: aObject[key], b: bObject[key] }))
}

function isListOfNonEmptyStrings(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string' && item.length > 0)
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** The first pattern in `a` that one MIME type can match together with a pattern in `b`. */
function getSharedPattern({ a, b }: { a: string[]; b: string[] }): string | undefined {
  return a.find((pattern) => b.some((other) => mimePatternsOverlap({ a: pattern, b: other })))
}
