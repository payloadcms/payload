import type { CollectionConfig } from 'payload'

import { createFolderField, createTagField } from 'payload'

export const joinedFolders = 'joined-folders'
export const joinedTags = 'joined-tags'
export const joinedTopics = 'joined-topics'
export const joinedPages = 'joined-pages'
export const joinedMedia = 'joined-media'
export const incompatibleFolders = 'joined-incompatible-folders'
export const incompatibleNumbers = 'joined-incompatible-numbers'
export const incompatibleText = 'joined-incompatible-text'

const name = () => ({ name: 'name', type: 'text', required: true }) as const
const folders: CollectionConfig = {
  slug: joinedFolders,
  trash: true,
  admin: { useAsTitle: 'name' },
  labels: { plural: 'Joined Directories', singular: 'Joined Directory' },
  fields: [name(), { name: 'localizedTitle', type: 'text', localized: true }],
  folders: { collectionSpecific: true },
  versions: { drafts: true },
}
const tags: CollectionConfig = {
  slug: joinedTags,
  admin: { useAsTitle: 'name' },
  fields: [name()],
  tags: true,
}
const topics: CollectionConfig = {
  slug: joinedTopics,
  admin: { useAsTitle: 'name' },
  fields: [name()],
  hierarchy: { parentFieldName: 'topicParent' },
}

function documents(slug: string): CollectionConfig {
  return {
    slug,
    trash: slug === joinedPages,
    access: { read: () => ({ visible: { equals: true } }) },
    admin: {
      baseFilter: () => ({ scope: { equals: 'public' } }),
      components:
        slug === joinedPages
          ? { Icon: '/components/ColoredDiagramIcon.tsx#ColoredDiagramIcon' }
          : undefined,
      useAsTitle: 'title',
    },
    fields: [
      { name: 'title', type: 'text', required: true },
      { name: 'summary', type: 'textarea' },
      { name: 'rank', type: 'number' },
      { name: 'localizedTitle', type: 'text', localized: true },
      { name: 'privateTitle', type: 'text', access: { read: () => false } },
      { name: 'scope', type: 'text' },
      { name: 'visible', type: 'checkbox' },
      createFolderField({ relationTo: folders.slug }),
      createTagField({ relationTo: tags.slug }),
      createTagField({ relationTo: topics.slug }),
    ],
  }
}

export const joinedCollections: CollectionConfig[] = [
  folders,
  tags,
  topics,
  { ...documents(joinedPages), versions: { drafts: true } },
  documents(joinedMedia),
  {
    slug: incompatibleFolders,
    admin: { useAsTitle: 'name' },
    fields: [name()],
    hierarchy: { parentFieldName: 'parent' },
  },
  ...[incompatibleNumbers, incompatibleText].map((slug): CollectionConfig => ({
    slug,
    admin: { useAsTitle: 'mixedValue' },
    fields: [
      { name: 'mixedValue', type: slug === incompatibleNumbers ? 'number' : 'text' },
      { name: 'linkedFolder', type: 'relationship', relationTo: incompatibleFolders },
      {
        name: 'linkedDocument',
        type: 'relationship',
        relationTo: [incompatibleNumbers, incompatibleText],
      },
      { name: 'labels', type: 'select', hasMany: true, options: ['campaign', 'internal'] },
      createFolderField({ relationTo: incompatibleFolders }),
    ],
  })),
]
