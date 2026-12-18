import type { CollectionConfig } from 'payload'

// Isolated collection used to reproduce the bug where selecting an `array` field as a
// whole dropped values stored in side tables (`_rels`, `_texts`, `_numbers`).
//
// It deliberately contains no `group`/`blocks`/top-level has-many field, so nothing
// else in a query turns those joins on and masks the array behaviour.
export const ArraySelectCollection: CollectionConfig = {
  slug: 'array-select',
  fields: [
    {
      name: 'title',
      type: 'text',
    },
    {
      name: 'items',
      type: 'array',
      fields: [
        {
          name: 'label',
          type: 'text',
        },
        // Monomorphic, non-has-many relationship: stored as a column on the array
        // table, so it was returned even before the fix (control).
        {
          name: 'one',
          type: 'relationship',
          relationTo: 'rels',
        },
        // Polymorphic relationship -> `_rels`.
        {
          name: 'poly',
          type: 'relationship',
          relationTo: ['rels', 'upload'],
        },
        // Has-many relationship -> `_rels`.
        {
          name: 'many',
          type: 'relationship',
          relationTo: 'rels',
          hasMany: true,
        },
        // Polymorphic has-many relationship -> `_rels`.
        {
          name: 'polyMany',
          type: 'relationship',
          relationTo: ['rels', 'upload'],
          hasMany: true,
        },
        // Has-many text -> `_texts`.
        {
          name: 'tags',
          type: 'text',
          hasMany: true,
        },
        // Has-many number -> `_numbers`.
        {
          name: 'weights',
          type: 'number',
          hasMany: true,
        },
      ],
    },
  ],
}
