import type { CollectionConfig, Field, GlobalConfig } from 'payload'

/** Names that GraphQL does not allow, so the schema exposes them with underscores. */
const fields: Field[] = [
  {
    name: 'my-text',
    type: 'text',
    validate: (value: unknown) => value !== 'invalid' || 'Invalid value',
  },
  { name: 'my-group', type: 'group', fields: [{ name: 'group-text', type: 'text' }] },
  { name: 'my-array', type: 'array', fields: [{ name: 'row-text', type: 'text' }] },
  {
    type: 'tabs',
    tabs: [
      { name: 'my-tab', fields: [{ name: 'tab-text', type: 'text' }] },
      { fields: [{ name: 'unnamed-tab-text', type: 'text' }], label: 'Unnamed' },
    ],
  },
]

export const SanitizedNames: CollectionConfig = {
  slug: 'sanitized-names',
  access: { create: () => true, read: () => true, update: () => true },
  fields,
  versions: false,
}

export const SanitizedNamesGlobal: GlobalConfig = {
  slug: 'sanitized-names-global',
  access: { read: () => true, update: () => true },
  fields,
  versions: false,
}
