import { createHash } from 'node:crypto'

import type { ReferenceID, ReferenceSource } from './types.js'

export const referenceHash = (parts: unknown[]) =>
  createHash('sha256').update(JSON.stringify(parts)).digest('hex')

export const referenceTargetKey = ({ id, collection }: { collection: string; id: ReferenceID }) =>
  referenceHash([collection, id])

export const referenceSourceKey = ({ sourceID, sourceSlug, sourceType }: ReferenceSource) =>
  referenceHash([sourceType, sourceSlug, sourceID])
