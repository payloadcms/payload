import type { CollectionSlug, Payload, TypedLocale } from '../../../index.js'
import type { DataFromCollectionSlug } from '../../config/types.js'
import type { Options as RestoreVersionOptions } from './restoreVersion.js'

import { NotFound } from '../../../errors/index.js'
import { createPayloadRequest } from '../../../utilities/createPayloadRequest.js'
import { restoreFileVersionOperation } from '../restoreFileVersion.js'

export type RestoreFileVersionOptions<TSlug extends CollectionSlug> = {
  /** The version ID containing the historical file. */
  id: number | string
  locale: NonNullable<TypedLocale>
} & Pick<
  RestoreVersionOptions<TSlug>,
  'collection' | 'context' | 'depth' | 'overrideAccess' | 'req' | 'user'
>

export async function restoreFileVersionLocal<TSlug extends CollectionSlug>(
  payload: Payload,
  options: RestoreFileVersionOptions<TSlug>,
): Promise<DataFromCollectionSlug<TSlug>> {
  const req = await createPayloadRequest({ ...options, payload })
  const collection = payload.collections[options.collection]
  if (!collection) {
    throw new NotFound(req.t)
  }
  return restoreFileVersionOperation({ ...options, collection, req }) as Promise<
    DataFromCollectionSlug<TSlug>
  >
}
