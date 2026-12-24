import type { CollectionSlug, PayloadTypesShape } from 'payload'

import type { PayloadSDK } from '../index.js'
import type { SelectFromCollectionSlug, TransformCollectionWithSelect } from '../types.js'
import type { FindOptions } from './find.js'

import { find } from './find.js'

export type FindOneOptions<
  T extends PayloadTypesShape,
  TSlug extends CollectionSlug<T>,
  TSelect extends SelectFromCollectionSlug<T, TSlug>,
> = {
  /**
   * When set to `true`, errors will not be thrown.
   * `null` will be returned instead.
   */
  disableErrors?: boolean
  /**
   * When set to `true`, throws an error if more than one document matches the query,
   * instead of returning the first one. Useful for lookups that should only ever match
   * one document, such as a slug or an external ID.
   *
   * Only documents this query can see count as duplicates, so documents hidden by access
   * control, `draft`, `locale` or `trash` are not checked.
   *
   * Combine with `disableErrors: true` to return `null` instead of throwing.
   * @default false
   */
  unique?: boolean
} & Omit<FindOptions<T, TSlug, TSelect>, 'limit' | 'page' | 'pagination'>

/**
 * Finds the first document matching `where` (ordered by `sort`), or `null` if none matches.
 * Sends a regular `find` request with `limit: 1` and `pagination: false`, so no count query runs.
 *
 * With `unique: true`, it fetches up to two documents so it can detect a duplicate match.
 */
export async function findOne<
  T extends PayloadTypesShape,
  TSlug extends CollectionSlug<T>,
  TSelect extends SelectFromCollectionSlug<T, TSlug>,
>(
  sdk: PayloadSDK<T>,
  options: FindOneOptions<T, TSlug, TSelect>,
  init?: RequestInit,
): Promise<null | TransformCollectionWithSelect<T, TSlug, TSelect>> {
  const { disableErrors, unique: isUnique = false, ...findOptions } = options

  try {
    const { docs } = await find<T, TSlug, TSelect>(
      sdk,
      {
        ...findOptions,
        limit: isUnique ? 2 : 1,
        pagination: false,
      },
      init,
    )

    if (isUnique && docs.length > 1) {
      throw new Error(
        `Expected at most one document in the "${String(options.collection)}" collection to match the query, but found more than one.`,
      )
    }

    return docs[0] ?? null
  } catch (err) {
    if (disableErrors) {
      return null
    }

    throw err
  }
}
