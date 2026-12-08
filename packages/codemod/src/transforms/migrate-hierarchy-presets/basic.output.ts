import type { CollectionConfig } from 'payload'

export const Folders: CollectionConfig = {
  slug: 'folders',
  fields: [],
  // Keep the default folder behavior.
  hierarchy: { preset: 'folders' },
}

export const Tags: CollectionConfig = {
  slug: 'tags',
  fields: [],
  hierarchy: { preset: 'tags' },
}

export const CustomFolders: CollectionConfig = {
  slug: 'custom-folders',
  fields: [],
  hierarchy: {
    ...sharedOptions,
    parentFieldName: 'parentFolder',
    admin: { injectSidebarTab: false },
    preset: 'folders',
  },
}

export const CustomTags: CollectionConfig = {
  slug: 'custom-tags',
  fields: [],
  hierarchy: {
    allowHasMany: false,
    slugify: (text) => text.toLowerCase(),
    preset: 'tags',
  },
}

export const Disabled: CollectionConfig = {
  slug: 'disabled',
  fields: [],
  hierarchy: true,
}

export const DisabledTags: CollectionConfig = {
  slug: 'disabled-tags',
  fields: [],
  hierarchy: { preset: 'folders' },
}
