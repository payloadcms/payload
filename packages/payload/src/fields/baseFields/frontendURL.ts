import type {
  DataFromCollectionSlug,
  SanitizedCollectionConfig,
} from '../../collections/config/types.js'
import type { DataFromGlobalSlug, SanitizedGlobalConfig } from '../../globals/config/types.js'
import type { CollectionSlug, GlobalSlug } from '../../index.js'
import type { JsonObject, PayloadRequest, SelectType } from '../../types/index.js'
import type { Field } from '../config/types.js'

import { flattenTopLevelFields } from '../../utilities/flattenTopLevelFields.js'
import { getSelectMode } from '../../utilities/getSelectMode.js'

export const frontendURLFieldName = 'frontendURL'

/**
 * Adds the virtual `frontendURL` field to a collection or global that defines `generateFrontendURL`.
 * Its value is set by {@link attachFrontendURL} once the rest of the document has been read.
 */
export const addFrontendURLField = ({
  entityLabel,
  fields,
}: {
  /** e.g. `Collection "pages"`, used in the error message */
  entityLabel: string
  fields: Field[]
}): Field[] => {
  const hasFieldNamedFrontendURL = flattenTopLevelFields(fields).some(
    (field) => 'name' in field && field.name === frontendURLFieldName,
  )

  if (hasFieldNamedFrontendURL) {
    throw new Error(
      `${entityLabel} has a field named "${frontendURLFieldName}", which is reserved when generateFrontendURL is set. Payload adds this field automatically, so rename or remove yours.`,
    )
  }

  fields.push({
    name: frontendURLFieldName,
    type: 'text',
    admin: {
      disabled: { bulkEdit: true },
      hidden: true,
    },
    virtual: true,
  })

  return fields
}

/**
 * Sets `doc.frontendURL` with the `generateFrontendURL` of the collection or global, when the read
 * selects it. Runs after all field hooks and populations so the function receives the document as
 * it is returned.
 */
export const attachFrontendURL = async ({
  collection,
  doc,
  global,
  locale,
  req,
  select,
}: {
  collection: null | SanitizedCollectionConfig
  doc: JsonObject
  global: null | SanitizedGlobalConfig
  locale: string
  req: PayloadRequest
  select?: SelectType
}): Promise<JsonObject> => {
  // With locale `all`, localized fields hold one value per locale, so there is no single URL.
  if (
    !(collection ?? global)?.generateFrontendURL ||
    locale === 'all' ||
    !isFrontendURLSelected(select)
  ) {
    return doc
  }

  let frontendURL: null | string | undefined

  // The doc may be partial (select, defaultPopulate), so a throwing function must not fail the read.
  try {
    if (collection) {
      frontendURL = await collection.generateFrontendURL?.({
        collection,
        doc: doc as Partial<DataFromCollectionSlug<CollectionSlug>>,
        req,
      })
    } else if (global) {
      frontendURL = await global.generateFrontendURL?.({
        doc: doc as Partial<DataFromGlobalSlug<GlobalSlug>>,
        global,
        req,
      })
    }
  } catch (err) {
    req.payload.logger.error({
      err,
      msg: `There was an error generating the frontend URL for ${(collection ?? global)?.slug}`,
    })
    frontendURL = null
  }

  doc[frontendURLFieldName] = frontendURL || null

  return doc
}

/**
 * `frontendURL` is opt-in, so reads that don't select it never pay for `generateFrontendURL`.
 */
const isFrontendURLSelected = (select?: SelectType): boolean =>
  Boolean(select && getSelectMode(select) === 'include' && select[frontendURLFieldName])
