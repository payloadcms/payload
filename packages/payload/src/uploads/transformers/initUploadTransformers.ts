import type { Config } from '../../config/types.js'
import type { SanitizedUploadConfig } from '../types.js'

import { InvalidConfiguration } from '../../errors/InvalidConfiguration.js'
import { mimePatternsOverlap } from '../mimePatternsOverlap.js'
import { getUploadVariantNameError, registerUploadVariants } from '../registerUploadVariants.js'
import { validateTransformers } from './validateTransformers.js'

/** Resolve each collection's upload transformer list before storage adapters and fields are built. */
export async function initUploadTransformers({ config }: { config: Config }): Promise<Config> {
  if (!config.collections) {
    return config
  }

  const collections: NonNullable<Config['collections']> = []

  for (const collection of config.collections) {
    if (!collection.upload || typeof collection.upload !== 'object') {
      collections.push(collection)
      continue
    }

    let upload: Partial<SanitizedUploadConfig> = collection.upload
    const { imageSizes = [], mimeTypes, transformers = [] } = collection.upload

    validateTransformers({ collectionSlug: collection.slug, transformers })

    validateImageSizes({ collectionSlug: collection.slug, imageSizes })

    const allowedImageTypes = (mimeTypes?.length ? mimeTypes : ['image/*']).filter((pattern) =>
      mimePatternsOverlap({ a: pattern, b: 'image/*' }),
    )
    const registeredImageSizes = new Set<string>()

    for (const transformer of transformers) {
      const registration = await transformer.init?.({ collection: { ...collection, upload } })

      if (registration?.hasImageAdjustments) {
        upload = { ...upload, hasImageAdjustments: true }
      }

      if (registration?.variants?.length) {
        if (!transformer.transformVariant && !transformer.handleRequest) {
          throw new InvalidConfiguration(
            `Transformer "${transformer.slug}" on collection "${collection.slug}" registers variants. Add transformVariant to store them or handleRequest to build them on request.`,
          )
        }

        upload = registerUploadVariants({
          collectionSlug: collection.slug,
          transformer,
          upload,
          variants: registration.variants,
        })

        if (
          transformer.mimeTypes.some(
            (pattern) =>
              mimePatternsOverlap({ a: pattern, b: 'image/*' }) &&
              allowedImageTypes.some((allowed) => mimePatternsOverlap({ a: pattern, b: allowed })),
          )
        ) {
          for (const { name } of registration.variants) {
            registeredImageSizes.add(name)
          }
        }
      }
    }

    const unregistered = imageSizes.filter(({ name }) => !registeredImageSizes.has(name))

    if (unregistered.length > 0) {
      throw new InvalidConfiguration(
        `Collection "${collection.slug}" has unregistered \`upload.imageSizes\` entries ${unregistered.map(({ name }) => `"${name}"`).join(', ')}. Register them with a transformer that supports the image MIME types allowed by this collection.`,
      )
    }

    collections.push({ ...collection, upload })
  }

  return { ...config, collections }
}

const IMAGE_SIZE_PROPERTIES = ['admin', 'fit', 'generateImageName', 'height', 'name', 'width']
const SHARP_MIGRATION =
  "Move processing options to the transformer's named override, such as sharpTransformer({ variants })."

function validateImageSizes({
  collectionSlug,
  imageSizes,
}: {
  collectionSlug: string
  imageSizes: unknown
}): void {
  const label = `Collection "${collectionSlug}" upload.imageSizes`

  if (!Array.isArray(imageSizes)) {
    throw new InvalidConfiguration(`${label} must be an array.`)
  }

  const seenNames = new Set<string>()

  for (const size of imageSizes) {
    if (!size || typeof size !== 'object' || Array.isArray(size)) {
      throw new InvalidConfiguration(`${label} entries must be objects.`)
    }

    const nameError = getUploadVariantNameError({ name: size.name, label, seenNames })
    if (nameError) {
      throw new InvalidConfiguration(nameError)
    }

    const unknownProperties = Object.keys(size).filter(
      (key) => !IMAGE_SIZE_PROPERTIES.includes(key),
    )

    if (unknownProperties.length > 0) {
      throw new InvalidConfiguration(
        `${label}."${size.name}" has unsupported options: ${unknownProperties.join(', ')}. ${SHARP_MIGRATION}`,
      )
    }

    const sizeLabel = `${label}."${size.name}"`

    if (size.fit !== undefined && size.fit !== 'cover' && size.fit !== 'contain') {
      throw new InvalidConfiguration(
        `${sizeLabel}.fit must be 'cover' or 'contain'. ${SHARP_MIGRATION} To pad with Sharp, use fit: 'contain' in the override.`,
      )
    }

    for (const key of ['height', 'width']) {
      const value = size[key]
      if (value !== undefined && (!Number.isInteger(value) || value <= 0)) {
        throw new InvalidConfiguration(`${sizeLabel}.${key} must be a positive integer.`)
      }
    }
  }
}
