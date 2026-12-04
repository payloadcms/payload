import type { CollectionSlug, Payload, PayloadTypes } from '../../../index.js'
import type {
  DraftTransformCollectionWithSelect,
  SelectType,
  TransformCollectionWithSelect,
} from '../../../types/index.js'
import type { DraftFlagFromCollectionSlug, SelectFromCollectionSlug } from '../../config/types.js'
import type { BaseFindOptions } from './find.js'

import { findLocal } from './find.js'

export type Options<
  TSlug extends CollectionSlug,
  TSelect extends SelectType,
> = DraftFlagFromCollectionSlug<TSlug> &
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
 */
export async function findOneLocal<
  TSlug extends CollectionSlug,
  TSelect extends SelectFromCollectionSlug<TSlug>,
  TDraft extends boolean = false,
>(
  payload: Payload,
  options: { draft?: TDraft } & FindOneOptions<TSlug, TSelect>,
): Promise<FindOneResult<TSlug, TSelect, TDraft>> {
  const result = await findLocal<TSlug, TSelect, TDraft>(payload, {
    ...(options as { draft?: TDraft } & BaseFindOptions<TSlug, TSelect>),
    limit: 1,
    pagination: false,
  })

  return result.docs[0] ?? null
}
