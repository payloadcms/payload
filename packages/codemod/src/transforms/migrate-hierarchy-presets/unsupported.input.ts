import type { CollectionConfig } from 'payload'

export const Dynamic: CollectionConfig = { slug: 'dynamic', fields: [], folders: options }
export const Shorthand: CollectionConfig = { slug: 'shorthand', fields: [], folders }
export const Getter: CollectionConfig = { slug: 'getter', fields: [], get tags() { return true } }
export const Conflict: CollectionConfig = { slug: 'conflict', fields: [], folders: true, hierarchy: true }
export const Both: CollectionConfig = { slug: 'both', fields: [], folders: true, tags: true }
export const Spread: CollectionConfig = { ...baseCollection, slug: 'spread', fields: [], tags: true }
export const Duplicate: CollectionConfig = { slug: 'duplicate', fields: [], tags: true, tags: false }

export const ComputedConflict: CollectionConfig = { slug: 'computed-conflict', fields: [], folders: true, ['hierarchy']: { parentFieldName: 'old' } }
export const ComputedDynamic: CollectionConfig = { slug: 'computed-dynamic', fields: [], folders: true, [key]: value }
export const PresetConflict: CollectionConfig = { slug: 'preset-conflict', fields: [], folders: { 'preset': 'folders' } }
export const WrappedOptions: CollectionConfig = { slug: 'wrapped-options', fields: [], folders: ({ parentFieldName: 'x' } satisfies { parentFieldName: string }) }
