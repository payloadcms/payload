import type { CollectionConfig as Collection } from 'payload'

import { buildConfig as configure } from 'payload'
import * as Payload from 'payload'

export const Satisfies = {
  slug: 'satisfies',
  fields: [],
  hierarchy: { preset: 'folders' },
} satisfies Collection

export const Asserted = ({
  slug: 'asserted',
  fields: [],
  hierarchy: { preset: 'tags' },
} as Payload.CollectionConfig)

export const Typed: Payload.CollectionConfig = {
  slug: 'typed',
  fields: [],
  hierarchy: { preset: 'folders' },
}

export default configure({
  collections: [
    { slug: 'inline', fields: [], hierarchy: { preset: 'tags' } },
  ],
})

export const namespaced = Payload.buildConfig({
  collections: [
    { slug: 'namespaced', fields: [], hierarchy: { preset: 'folders' } },
  ],
})

export const Collections: Collection[] = [
  { slug: 'typed-array', fields: [], hierarchy: { preset: 'folders' } },
]

export const makeCollection = (): Collection => ({
  slug: 'returned',
  fields: [],
  hierarchy: { preset: 'tags' },
})

export const wrapped = configure(({
  collections: [
    { slug: 'wrapped', fields: [], hierarchy: { preset: 'folders' } },
  ],
}))

export const ReadonlyCollections: readonly Collection[] = [
  { slug: 'readonly', fields: [], hierarchy: { preset: 'tags' } },
]

export const conditional = (): Collection => flag
  ? { slug: 'yes', fields: [], hierarchy: { preset: 'tags' } }
  : { slug: 'no', fields: [], hierarchy: { preset: 'folders' } }

export const Computed: Collection = { slug: 'computed', fields: [], hierarchy: { preset: 'tags' } }
