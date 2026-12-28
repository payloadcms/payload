import { describe, expect, it } from 'vitest'

import type { CollectionConfig } from '../collections/config/types.js'
import type { Config } from '../config/types.js'

import { sanitizeHierarchyCollection } from './sanitizeHierarchyCollection.js'

describe('sanitizeHierarchyCollection', () => {
  it.each([{ relationTo: ['pages', 'posts'] }, { relationTo: 'posts' }])(
    'should reject a hierarchy parent with relationTo $relationTo',
    ({ relationTo }) => {
      const collection: CollectionConfig = {
        slug: 'pages',
        fields: [{ name: 'parent', type: 'relationship', hasMany: false, relationTo }],
        hierarchy: { parentFieldName: 'parent' },
      }

      expect(() => sanitizeHierarchyCollection(collection, {} as Config)).toThrow(
        'Hierarchy parent field "parent" in collection "pages" must use relationTo: "pages"',
      )
    },
  )
})
