import path from 'path'
import { fileURLToPath } from 'url'

export const usersSlug = 'users'
export const transformerMediaSlug = 'transformer-media'
export const resizePreviewMediaSlug = 'resize-preview-media'
export const outsideFitMediaSlug = 'outside-fit-media'
export const variantMediaSlug = 'variant-media'
export const requestVariantsMediaSlug = 'request-variants-media'
export const convertedVariantMediaSlug = 'converted-variant-media'
export const contractMediaSlug = 'contract-media'
export const hookVariantMediaSlug = 'hook-variant-media'
export const imageHookMediaSlug = 'image-hook-media'
export const versionedHookVariantMediaSlug = 'versioned-hook-variant-media'
export const noLocalStorageHookVariantMediaSlug = 'no-local-storage-hook-variant-media'
export const contractMediaDir = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  'contract-media',
)
export const severalOwnersMediaSlug = 'several-owners-media'
export const unstoredRequestVariantsMediaSlug = 'unstored-request-variants-media'
