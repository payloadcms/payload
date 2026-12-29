import type {
  ApplyDisableErrors,
  CollectionSlug,
  FindOptions,
  PayloadTypesShape,
  SelectType,
  TypedLocale,
} from 'payload'

import type { PayloadSDK } from '../index.js'
import type {
  JoinQuery,
  PopulateType,
  SelectFromCollectionSlug,
  TransformCollectionWithSelect,
} from '../types.js'

import { encodePathSegment } from '../utilities/encodePathSegment.js'

export type FindByIDOptions<
  T extends PayloadTypesShape,
  TSlug extends CollectionSlug<T>,
  TDisableErrors extends boolean,
  TSelect extends SelectFromCollectionSlug<T, TSlug>,
> = {
  /**
   * the Collection slug to operate against.
   */
  collection: TSlug
  /**
   * [Control auto-population](https://payloadcms.com/docs/queries/depth) of nested relationship and upload fields.
   */
  depth?: number
  /**
   * When set to `true`, errors will not be thrown.
   * `null` will be returned instead, if the document on this ID was not found.
   */
  disableErrors?: TDisableErrors
  /**
   * Whether the document should be queried from the versions table/collection or not. [More](https://payloadcms.com/docs/versions/drafts#draft-api)
   */
  draft?: boolean
  /**
   * Specify a [fallback locale](https://payloadcms.com/docs/configuration/localization) to use for any returned documents.
   */
  fallbackLocale?: false | TypedLocale<T>
  /**
   * The ID of the document to find.
   */
  id: number | string
  /**
   * The [Join Field Query](https://payloadcms.com/docs/fields/join#query-options).
   * Pass `false` to disable all join fields from the result.
   */
  joins?: JoinQuery<T, TSlug>
  /**
   * Specify [locale](https://payloadcms.com/docs/configuration/localization) for any returned documents.
   */
  locale?: 'all' | TypedLocale<T>
  /**
   * Specify [populate](https://payloadcms.com/docs/queries/select#populate) to control which fields to include to the result from populated documents.
   */
  populate?: PopulateType<T>
  /**
   * When `true`, returns the document even if it is trashed. No effect unless the collection has `trash` enabled.
   * @default false
   */
  trash?: boolean
} & Pick<FindOptions<TSlug, SelectType & TSelect>, 'select'>

export async function findByID<
  T extends PayloadTypesShape,
  TSlug extends CollectionSlug<T>,
  TDisableErrors extends boolean,
  TSelect extends SelectFromCollectionSlug<T, TSlug>,
>(
  sdk: PayloadSDK<T>,
  options: FindByIDOptions<T, TSlug, TDisableErrors, TSelect>,
  init?: RequestInit,
): Promise<ApplyDisableErrors<TransformCollectionWithSelect<T, TSlug, TSelect>, TDisableErrors>> {
  try {
    const response = await sdk.request({
      args: options,
      init,
      method: 'GET',
      path: `/${encodePathSegment({ segment: options.collection })}/${encodePathSegment({ segment: options.id })}`,
    })

    return response.json()
  } catch (err) {
    if (options.disableErrors) {
      // @ts-expect-error generic nullable
      return null
    }

    throw err
  }
}
