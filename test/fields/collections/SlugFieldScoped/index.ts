import type { CollectionConfig } from 'payload'

import { slugFieldScopedSlug } from '../../slugs.js'

export const SlugFieldScoped: CollectionConfig = {
  slug: slugFieldScopedSlug,
  fields: [
    { name: 'title', type: 'text' },
    {
      name: 'tenant',
      type: 'text',
      access: { read: ({ req }) => !req.context.hideTenant },
    },
    {
      name: 'slug',
      type: 'slug',
      access: { read: ({ req }) => !req.context.hideSlug },
      unique: false,
      useAsSlug: 'title',
    },
    {
      name: 'localizedTenant',
      type: 'text',
      access: { read: ({ req }) => req.context.hideTenantInLocale !== req.locale },
      localized: true,
    },
    {
      name: 'localizedSlug',
      type: 'slug',
      localized: true,
      unique: false,
      useAsSlug: 'title',
    },
    {
      name: 'hookedTenant',
      type: 'text',
      hooks: { beforeChange: [({ req, value }) => req.context.hookedTenant ?? value] },
    },
    { name: 'hookedSlug', type: 'slug', unique: false, useAsSlug: 'title' },
    { name: 'partialTenant', type: 'text' },
    { name: 'partialMarker', type: 'text' },
    { name: 'partialSlug', type: 'slug', unique: false, useAsSlug: 'title' },
  ],
  indexes: [
    { fields: ['tenant', 'slug'], unique: true },
    { fields: ['localizedTenant', 'localizedSlug'], unique: true },
    { fields: ['hookedTenant', 'hookedSlug'], unique: true },
    {
      fields: ['partialTenant', 'partialSlug'],
      requireExists: ['partialMarker'],
      unique: true,
    },
  ],
  versions: false,
}
