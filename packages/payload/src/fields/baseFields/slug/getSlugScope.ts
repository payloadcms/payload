import type { SanitizedCollectionConfig } from '../../../collections/config/types.js'
import type { JsonObject, Where } from '../../../types/index.js'

import { getObjectDotNotation } from '../../../utilities/getObjectDotNotation.js'

type Args = {
  collection: SanitizedCollectionConfig
  data?: JsonObject
  /** Set when localized values in `data` are keyed by locale, to read the values of this one. */
  dataLocale?: string
  /** Name of the slug field. */
  field: string
  /** Supplies the scope's values when a partial update leaves them out of `data`. */
  originalDoc?: JsonObject
  /** The slug field's `unique` option. */
  unique?: boolean
}

/**
 * A slug field with `unique: false` can still be unique within a scope, e.g. per tenant, through a
 * unique compound index. Returns the constraint that limits a uniqueness check to the scope of the
 * document being written, or `undefined` when the slug has to be unique in the whole collection.
 */
export const getSlugScope = ({
  collection,
  data = {},
  dataLocale,
  field,
  originalDoc = {},
  unique,
}: Args): undefined | Where => {
  if (unique !== false) {
    return undefined
  }

  const scopes = collection.sanitizedIndexes
    .filter((index) => index.unique && index.fields.some(({ path }) => path === field))
    .map(({ fields }) => ({
      and: fields
        .filter(({ path }) => path !== field)
        .map(({ localizedPath, path, pathHasLocalized }): Where => {
          const dataPath =
            dataLocale && pathHasLocalized ? localizedPath.replaceAll('<locale>', dataLocale) : path

          return {
            [path]: {
              equals:
                getObjectDotNotation(data, dataPath, getObjectDotNotation(originalDoc, dataPath)) ??
                null,
            },
          }
        }),
    }))

  return scopes.length ? { or: scopes } : undefined
}
