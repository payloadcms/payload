export type ReferenceID = number | string

export type ReferenceSource = {
  sourceID?: ReferenceID
  sourceSlug: string
  sourceType: 'collection' | 'global'
}

export type ReferenceLocator = {
  anchors: { id: ReferenceID; index: number }[]
  locale?: string
  localeIndex?: number
  path: (number | string)[]
  polymorphic: boolean
  relationTo: string[]
  version: 1
}

export type ReferenceOccurrence = {
  locale?: string
  locator: ReferenceLocator
  occurrenceKey: string
  schemaPath: string
  targetCollection: string
  targetID: ReferenceID
  targetKey: string
}

export type ReferenceRow = {
  edgeKey: string
  id: ReferenceID
  sourceKey: string
  sourceStatus: 'draft' | 'published'
} & ReferenceOccurrence &
  ReferenceSource
