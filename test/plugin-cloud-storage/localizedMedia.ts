import type { CollectionConfig } from 'payload'

export const localizedMediaSlug = 'localized-media'
export const localizedMedia: CollectionConfig = {
  slug: localizedMediaSlug,
  fields: [],
  select: ({ operation }) => (operation === 'restoreVersion' ? { filename: true } : undefined),
  upload: { localized: true },
  versions: true,
}
