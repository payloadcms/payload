import type { CollectionConfig } from 'payload'

export const Folders: CollectionConfig = {
  slug: 'folders',
  fields: [],
  // Keep the default folder behavior.
  folders: true,
}

export const Tags: CollectionConfig = {
  slug: 'tags',
  fields: [],
  tags: true,
}

export const CustomFolders: CollectionConfig = {
  slug: 'custom-folders',
  fields: [],
  folders: {
    ...sharedOptions,
    parentFieldName: 'parentFolder',
    admin: { injectSidebarTab: false },
  },
}

export const CustomTags: CollectionConfig = {
  slug: 'custom-tags',
  fields: [],
  tags: {
    allowHasMany: false,
    slugify: (text) => text.toLowerCase(),
  },
}

export const Disabled: CollectionConfig = {
  slug: 'disabled',
  fields: [],
  folders: false,
  tags: false,
  hierarchy: true,
}

export const DisabledTags: CollectionConfig = {
  slug: 'disabled-tags',
  fields: [],
  folders: true,
  tags: false,
}
