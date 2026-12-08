import type { CollectionSlug, TypedFallbackLocale } from '../../../index.js'
import type {
  PayloadRequest,
  PopulateType,
  SelectType,
  TransformCollectionWithSelect,
} from '../../../types/index.js'
import type {
  DataFromCollectionSlug,
  SanitizedCollectionConfig,
  SelectFromCollectionSlug,
} from '../../config/types.js'

import { NotFound } from '../../../errors/index.js'
import { afterRead } from '../../../fields/hooks/afterRead/index.js'
import { resolveSelect } from '../../../utilities/resolveSelect.js'
import { sanitizeSelect } from '../../../utilities/sanitizeSelect.js'

type Args = {
  collection: SanitizedCollectionConfig
  depth: number
  fallbackLocale: TypedFallbackLocale
  id: number | string
  locale: string
  overrideAccess?: boolean
  populate?: PopulateType
  req: PayloadRequest
  select?: SelectType
  showHiddenFields: boolean
}

export async function readAlreadyTrashedHierarchyDocument<
  TSlug extends CollectionSlug,
  TSelect extends SelectFromCollectionSlug<TSlug>,
>({
  id,
  collection,
  depth,
  fallbackLocale,
  locale,
  overrideAccess,
  populate,
  req,
  select: incomingSelect,
  showHiddenFields,
}: Args): Promise<TransformCollectionWithSelect<TSlug, TSelect>> {
  const storedDoc = await req.payload.db.findOne<DataFromCollectionSlug<TSlug>>({
    collection: collection.slug,
    locale,
    req,
    where: { id: { equals: id } },
  })
  if (!storedDoc) {
    throw new NotFound(req.t)
  }

  const select = sanitizeSelect({
    fields: collection.flattenedFields,
    select: resolveSelect({
      config: collection.select,
      operation: 'update',
      req,
      select: incomingSelect,
    }),
  })
  let result = await afterRead({
    collection,
    context: req.context,
    depth,
    doc: storedDoc,
    draft: false,
    fallbackLocale,
    global: null,
    locale,
    overrideAccess: Boolean(overrideAccess),
    populate,
    req,
    select,
    showHiddenFields,
  })
  if (collection.hooks?.afterRead?.length) {
    for (const hook of collection.hooks.afterRead) {
      result =
        (await hook({
          collection,
          context: req.context,
          doc: result,
          overrideAccess,
          req,
        })) || result
    }
  }
  if (collection.auth) {
    result = { ...result, collection: collection.slug }
  }
  return result as TransformCollectionWithSelect<TSlug, TSelect>
}
