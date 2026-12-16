import type { SanitizedCollectionConfig } from '../collections/config/types.js'
import type { Field } from '../fields/config/types.js'
import type { JsonObject, PayloadRequest } from '../types/index.js'
import type { EffectiveOperation, EffectiveWrite } from './effectiveOperations.js'

import { cloneValidationData } from '../utilities/cloneValidationRequest.js'
import { getLocaleValue, hasLocalizedEditorFields } from '../utilities/flattenDataByLocale.js'
import { getLocalizationSource } from '../utilities/getLocalizationSource.js'
import { hasLocalizeStatusEnabled } from '../utilities/getVersionsConfig.js'
import { traverseFields } from '../utilities/traverseFields.js'
import { getLatestCollectionVersion } from '../versions/getLatestCollectionVersion.js'
import { isolateBranchState } from './resolveBranch.js'
import { branchField, MAIN_BRANCH } from './types.js'

type Entity = { fields: Field[]; hasLocalizedFields: boolean }
const requiresEditorInspection = new WeakMap<Entity, boolean>()

/** Use the same locales for access checks, validation, and writes to main. */
export async function getCollectionMergeLocales({
  collection,
  docID,
  latestDraft,
  req,
  write,
}: {
  collection: SanitizedCollectionConfig
  docID: number | string
  latestDraft?: EffectiveWrite['data']
  req: PayloadRequest
  write: EffectiveWrite
}): Promise<string[] | undefined> {
  const locales = getLocalizedMergeLocales({
    data: write.data,
    entity: collection,
    operation: write.operation,
    req,
  })
  // A dynamic editor can expose different fields for each request locale. Keep its configured writes.
  if (
    !locales ||
    write.operation === 'create' ||
    write.trashState ||
    requiresEditorInspection.get(collection) ||
    locales.length === 1
  ) {
    return locales
  }

  const { localization } = req.payload.config
  if (!localization) {
    return
  }

  const isLocalizedPublish = write.operation === 'publish' && hasLocalizeStatusEnabled(collection)
  const hasTranslation = ({
    document,
    locale,
  }: {
    document: EffectiveWrite['data']
    locale: string
  }) => {
    const data = cloneValidationData({ data: document, deferPropertyCopies: true })

    // MongoDB can default an empty locale to draft. That alone requires no write to main.
    if (isLocalizedPublish && getLocaleValue({ locale, value: data._status }) === 'draft') {
      delete data._status
    }

    const localeReq = isolateBranchState({ req })
    localeReq.locale = locale
    return hasLocalizedStoredFields({
      data,
      fields: collection.fields,
      locale,
      req: localeReq,
    })
  }

  // A branch may have both stored translations and separate drafts. Never publish
  // an absent translation, as that would copy main's latest draft into its row.
  const sourceLocales = locales.filter(
    (locale) =>
      hasTranslation({ document: write.data, locale }) ||
      (latestDraft && hasTranslation({ document: latestDraft, locale })),
  )
  if (isLocalizedPublish || sourceLocales.length === locales.length) {
    return sourceLocales
  }

  // Include translations on main so that clearing the last value in a locale still runs validation.
  const main = await getLatestCollectionVersion({
    id: docID,
    config: collection,
    payload: req.payload,
    query: {
      branch: false,
      collection: collection.slug,
      locale: 'all',
      where: { and: [{ id: { equals: docID } }, { [branchField]: { equals: MAIN_BRANCH } }] },
    },
    req,
  })
  const storedLocales = new Set(sourceLocales)
  const writeLocales = locales.filter(
    (locale) => storedLocales.has(locale) || (main && hasTranslation({ document: main, locale })),
  )

  // A document with only shared values still needs one update.
  return writeLocales.length ? writeLocales : [localization.defaultLocale]
}

/** A reader without a static schema can expose either shared or localized fields for this document. */
export function getLocalizedMergeLocales({
  data,
  entity,
  operation,
  req,
}: {
  data: JsonObject
  entity: Entity
  operation: EffectiveOperation
  req: PayloadRequest
}): string[] | undefined {
  if (!entity.hasLocalizedFields || operation === 'delete') {
    return
  }

  const { blocks, localization } = req.payload.config
  if (!localization) {
    return
  }

  // A create carries the entire stored row. Its secondary locales still need validation.
  if (operation === 'create') {
    return localization.localeCodes
  }

  let shouldInspectEditor = requiresEditorInspection.get(entity)
  if (shouldInspectEditor === undefined) {
    shouldInspectEditor = getLocalizationSource({ blocks, fields: entity.fields }) === 'dynamic'
    requiresEditorInspection.set(entity, shouldInspectEditor)
  }
  if (!shouldInspectEditor) {
    return localization.localeCodes
  }

  for (const locale of localization.localeCodes) {
    const localeReq = isolateBranchState({ req })
    localeReq.locale = locale
    if (
      hasLocalizedStoredFields({
        data: cloneValidationData({ data, deferPropertyCopies: true }),
        fields: entity.fields,
        req: localeReq,
      })
    ) {
      return localization.localeCodes
    }
  }
}

function hasLocalizedStoredFields({
  data,
  fields,
  locale,
  req,
}: {
  data: JsonObject
  fields: Field[]
  locale?: string
  req: PayloadRequest
}): boolean {
  let hasLocalizedFields = false
  traverseFields({
    callback: ({ field, parentIsLocalized, ref }) => {
      if (hasLocalizedFields) {
        return true
      }
      if (parentIsLocalized) {
        return
      }
      if ('localized' in field && field.localized && 'name' in field) {
        hasLocalizedFields =
          locale === undefined ||
          getLocaleValue({ locale, value: (ref as JsonObject)[field.name] }) != null
      } else if (
        field.type === 'richText' &&
        typeof field.editor === 'object' &&
        field.editor.getStoredSubFields &&
        hasLocalizedEditorFields({ config: req.payload.config, editor: field.editor })
      ) {
        const value = (ref as JsonObject)[field.name]
        if (value) {
          for (const node of field.editor.getStoredSubFields({ req, value })) {
            if (hasLocalizedStoredFields({ data: node.data, fields: node.fields, locale, req })) {
              hasLocalizedFields = true
              break
            }
          }
        }
      }
      return hasLocalizedFields
    },
    config: req.payload.config,
    fields,
    fillEmpty: false,
    ref: data,
  })
  return hasLocalizedFields
}
