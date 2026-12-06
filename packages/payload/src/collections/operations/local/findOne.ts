import type { CollectionSlug, Payload, PayloadTypes } from '../../../index.js'
import type {
  DraftTransformCollectionWithSelect,
  SelectType,
  TransformCollectionWithSelect,
} from '../../../types/index.js'
import type { DraftFlagFromCollectionSlug, SelectFromCollectionSlug } from '../../config/types.js'
import type { BaseFindOptions } from './find.js'

import { APIError } from '../../../errors/index.js'
import { findLocal } from './find.js'

export type Options<TSlug extends CollectionSlug, TSelect extends SelectType> = {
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
} & DraftFlagFromCollectionSlug<TSlug> &
  Omit<BaseFindOptions<TSlug, TSelect>, 'limit' | 'page' | 'pagination'>

export type FindOneOptions<TSlug extends CollectionSlug, TSelect extends SelectType> = Options<
  TSlug,
  TSelect
>

export type FindOneResult<
  TSlug extends CollectionSlug,
  TSelect extends SelectType,
  TDraft extends boolean,
> =
  | null
  | (TDraft extends true
      ? PayloadTypes extends { strictDraftTypes: true }
        ? DraftTransformCollectionWithSelect<TSlug, TSelect>
        : TransformCollectionWithSelect<TSlug, TSelect>
      : TransformCollectionWithSelect<TSlug, TSelect>)

/**
 * Finds the first document matching `where` (ordered by `sort`), or `null` if none matches.
 * Runs the regular `find` operation with `limit: 1` and `pagination: false`, so all `find`
 * hooks and access control apply and no count query is executed.
 *
 * With `unique: true`, it fetches up to two documents so it can detect a duplicate match.
 */
export async function findOneLocal<
  TSlug extends CollectionSlug,
  TSelect extends SelectFromCollectionSlug<TSlug>,
  TDraft extends boolean = false,
>(
  payload: Payload,
  options: { draft?: TDraft } & FindOneOptions<TSlug, TSelect>,
): Promise<FindOneResult<TSlug, TSelect, TDraft>> {
  const { unique: isUnique = false, ...findOptions } = options

  const result = await findLocal<TSlug, TSelect, TDraft>(payload, {
    ...(findOptions as { draft?: TDraft } & BaseFindOptions<TSlug, TSelect>),
    limit: isUnique ? 2 : 1,
    pagination: false,
  })

  if (isUnique && result.docs.length > 1) {
    if (options.disableErrors) {
      return null
    }

    throw new APIError(
      `Expected at most one document in the "${String(options.collection)}" collection to match the query, but found more than one.`,
    )
  }

  return result.docs[0] ?? null
}
