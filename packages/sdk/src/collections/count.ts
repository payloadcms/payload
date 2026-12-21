import type { CollectionSlug, PayloadTypesShape, TypedLocale, Where } from 'payload'

import type { PayloadSDK } from '../index.js'

import { encodePathSegment } from '../utilities/encodePathSegment.js'

export type CountOptions<T extends PayloadTypesShape, TSlug extends CollectionSlug<T>> = {
  /**
   * the Collection slug to operate against.
   */
  collection: TSlug
  /**
   *  Specify [locale](https://payloadcms.com/docs/configuration/localization) for any returned documents.
   */
  locale?: 'all' | TypedLocale<T>
  /**
   * When `true`, the count includes trashed documents (same semantics as `find`). No effect unless the collection has `trash` enabled.
   * @default false
   */
  trash?: boolean
  /**
   * A filter [query](https://payloadcms.com/docs/queries/overview)
   */
  where?: Where
}

export async function count<T extends PayloadTypesShape, TSlug extends CollectionSlug<T>>(
  sdk: PayloadSDK<T>,
  options: CountOptions<T, TSlug>,
  init?: RequestInit,
): Promise<{ totalDocs: number }> {
  const response = await sdk.request({
    args: options,
    init,
    method: 'GET',
    path: `/${encodePathSegment({ segment: options.collection })}/count`,
  })

  return response.json()
}
