import type { CollectionConfig as Collection } from 'payload'

import { buildConfig as configure } from 'payload'
import * as Payload from 'payload'

export const Satisfies = {
  slug: 'satisfies',
  fields: [],
  folders: true,
} satisfies Collection

export const Asserted = ({
  slug: 'asserted',
  fields: [],
  tags: true,
} as Payload.CollectionConfig)

export const Typed: Payload.CollectionConfig = {
  slug: 'typed',
  fields: [],
  'folders': true,
}

export default configure({
  collections: [
    { slug: 'inline', fields: [], tags: true },
  ],
})

export const namespaced = Payload.buildConfig({
  collections: [
    { slug: 'namespaced', fields: [], folders: true },
  ],
})

export const Collections: Collection[] = [
  { slug: 'typed-array', fields: [], folders: true },
]

export const makeCollection = (): Collection => ({
  slug: 'returned',
  fields: [],
  tags: true,
})

export const wrapped = configure(({
  collections: [
    { slug: 'wrapped', fields: [], folders: true },
  ],
}))

export const ReadonlyCollections: readonly Collection[] = [
  { slug: 'readonly', fields: [], tags: true },
]

export const conditional = (): Collection => flag
  ? { slug: 'yes', fields: [], tags: true }
  : { slug: 'no', fields: [], folders: true }

export const Computed: Collection = { slug: 'computed', fields: [], ['tags']: true }
