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
  req,
  write,
}: {
  collection: SanitizedCollectionConfig
  docID: number | string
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

  const getLocaleScope = ({ document, locale }: { document: JsonObject; locale: string }) => {
    const data = cloneValidationData({ data: document, deferPropertyCopies: true })

    // MongoDB can default an empty locale to draft. That alone requires no write to main.
    if (
      write.operation === 'publish' &&
      hasLocalizeStatusEnabled(collection) &&
      data._status?.[locale] === 'draft'
    ) {
      delete data._status
    }

    const localeReq = isolateBranchState({ req })
    localeReq.locale = locale
    return getStoredLocaleScope({
      data,
      fields: collection.fields,
      locale,
      req: localeReq,
    })
  }

  const translatedLocales = new Set<string>()
  const collectLocales = ({ document }: { document: JsonObject }) => {
    for (const locale of locales) {
      const scope = getLocaleScope({ document, locale })
      if (scope === 'all') {
        return true
      }
      if (scope === 'current') {
        translatedLocales.add(locale)
      }
    }
    return translatedLocales.size === locales.length
  }
  if (collectLocales({ document: write.data })) {
    return locales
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
  if (main && collectLocales({ document: main })) {
    return locales
  }

  // A document with only shared values still needs one update.
  return translatedLocales.size
    ? locales.filter((locale) => translatedLocales.has(locale))
    : [localization.defaultLocale]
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
      getStoredLocaleScope({
        data: cloneValidationData({ data, deferPropertyCopies: true }),
        fields: entity.fields,
        req: localeReq,
      })
    ) {
      return localization.localeCodes
    }
  }
}

/** Dynamic editor schemas can vary by request locale, even alongside ordinary localized fields. */
function getStoredLocaleScope({
  data,
  fields,
  locale,
  req,
}: {
  data: JsonObject
  fields: Field[]
  locale?: string
  req: PayloadRequest
}): 'all' | 'current' | undefined {
  let scope: 'all' | 'current' | undefined
  traverseFields({
    callback: ({ field, next, parentIsLocalized, ref }) => {
      if (scope === 'all') {
        return true
      }
      if (parentIsLocalized) {
        return
      }
      if ('localized' in field && field.localized && 'name' in field) {
        if (locale === undefined) {
          scope = 'all'
          return true
        }
        const value = getLocaleValue({ locale, value: (ref as JsonObject)[field.name] })
        // Drizzle fills missing hasMany values with empty arrays, including untranslated locales.
        const isEmptyList =
          'hasMany' in field && field.hasMany && Array.isArray(value) && value.length === 0
        if (value != null && !isEmptyList) {
          scope = 'current'
        }
        // Children of localized containers share their parent's locale.
        if (field.type !== 'tab') {
          next?.()
        }
      } else if (
        field.type === 'richText' &&
        typeof field.editor === 'object' &&
        field.editor.getStoredSubFields &&
        hasLocalizedEditorFields({ config: req.payload.config, editor: field.editor })
      ) {
        const value = (ref as JsonObject)[field.name]
        if (value) {
          for (const node of field.editor.getStoredSubFields({ req, value })) {
            scope =
              getStoredLocaleScope({
                data: node.data,
                fields: node.fields,
                locale: field.editor.getSubFieldSchemas ? locale : undefined,
                req,
              }) ?? scope
            if (scope === 'all') {
              return true
            }
          }
        }
      }
    },
    config: req.payload.config,
    fields,
    fillEmpty: false,
    ref: data,
  })
  return scope
}
