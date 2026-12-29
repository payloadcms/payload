import type { SanitizedCollectionConfig } from '../collections/config/types.js'
import type { Field } from '../fields/config/types.js'
import type { SanitizedGlobalConfig } from '../globals/config/types.js'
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

type Entity = Pick<
  SanitizedCollectionConfig | SanitizedGlobalConfig,
  'fields' | 'hasLocalizedFields' | 'versions'
>
const editorLocalization = new WeakMap<Entity, 'dynamic' | 'mixed' | 'static'>()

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
  if (!locales || write.operation === 'create' || write.trashState || locales.length === 1) {
    return locales
  }

  const { localization } = req.payload.config
  if (!localization) {
    return
  }

  const hasLocalizedStatus = hasLocalizeStatusEnabled(collection)
  const isLocalizedPublish = write.operation === 'publish' && hasLocalizedStatus
  // Dynamic-only collections have already been checked by getLocalizedMergeLocales.
  const mode = editorLocalization.get(collection)
  let needsAllLocales = mode === 'dynamic'
  const shouldCheckEditor = () => mode === 'mixed' && !needsAllLocales

  const getLocaleScope = ({
    document,
    locale,
  }: {
    document: EffectiveWrite['data']
    locale: string
  }) => {
    const data = cloneValidationData({ data: document, deferPropertyCopies: true })

    // MongoDB can default an empty locale to draft. That alone requires no write to main.
    if (hasLocalizedStatus && getLocaleValue({ locale, value: data._status }) === 'draft') {
      delete data._status
    }

    const localeReq = isolateBranchState({ req })
    localeReq.locale = locale
    return getStoredLocaleScope({
      checkDynamicEditors: shouldCheckEditor(),
      data,
      fields: collection.fields,
      locale,
      req: localeReq,
    })
  }

  const translatedLocales = new Set<string>()
  const collectLocales = ({ document }: { document: EffectiveWrite['data'] }) => {
    for (const locale of locales) {
      if (needsAllLocales && !isLocalizedPublish) {
        return
      }
      // The draft or main can expose a dynamic field absent from the branch row.
      if (translatedLocales.has(locale) && !shouldCheckEditor()) {
        continue
      }
      const scope = getLocaleScope({ document, locale })
      needsAllLocales ||= scope.hasDynamicFields
      if (scope.hasTranslation) {
        translatedLocales.add(locale)
      }
    }
  }

  // A branch may have both stored translations and separate drafts.
  collectLocales({ document: write.data })
  if (latestDraft) {
    collectLocales({ document: latestDraft })
  }
  if (translatedLocales.size === locales.length || (needsAllLocales && !isLocalizedPublish)) {
    return locales
  }
  if (isLocalizedPublish && !needsAllLocales) {
    return locales.filter((locale) => translatedLocales.has(locale))
  }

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
  if (isLocalizedPublish) {
    // Keep empty editor locales, but never publish a translation found only on
    // main. An empty update would copy main's latest draft into the live row.
    return locales.filter(
      (locale) =>
        translatedLocales.has(locale) ||
        !main ||
        !getLocaleScope({ document: main, locale }).hasTranslation,
    )
  }

  // Include translations on main so that clearing the last value in a locale still runs validation.
  if (main) {
    collectLocales({ document: main })
  }

  if (needsAllLocales) {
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

  // On create, only Payload's per-locale status can identify missing translations.
  if (operation === 'create') {
    const status = hasLocalizeStatusEnabled(entity) ? data._status : undefined
    if (status && typeof status === 'object') {
      return localization.localeCodes.filter((locale) => Object.hasOwn(status, locale))
    }
    return localization.localeCodes
  }

  let mode = editorLocalization.get(entity)
  if (!mode) {
    const schema = { blocks, fields: entity.fields }
    if (getLocalizationSource({ ...schema, onlyDynamicEditors: true }) === 'dynamic') {
      mode = getLocalizationSource(schema) === 'dynamic' ? 'dynamic' : 'mixed'
    } else {
      mode = 'static'
    }
    editorLocalization.set(entity, mode)
  }
  // Only a dynamic editor without any static localized fields can be entirely shared.
  if (mode !== 'dynamic') {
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
      }).hasTranslation
    ) {
      return localization.localeCodes
    }
  }
}

/** A dynamic editor can expose localized fields even when this locale has no stored value. */
function getStoredLocaleScope({
  checkDynamicEditors = false,
  data,
  fields,
  locale,
  req,
}: {
  checkDynamicEditors?: boolean
  data: JsonObject
  fields: Field[]
  locale?: string
  req: PayloadRequest
}) {
  let hasDynamicFields = false
  let hasTranslation = false

  function inspect({
    data,
    fields,
    isDynamic,
  }: {
    data: JsonObject
    fields: Field[]
    isDynamic: boolean
  }) {
    traverseFields({
      callback: ({ field, next, parentIsLocalized, ref }) => {
        if (parentIsLocalized) {
          return
        }
        if ('localized' in field && field.localized && 'name' in field) {
          hasDynamicFields ||= isDynamic
          if (locale === undefined) {
            hasTranslation = true
            return true
          }
          const value = getLocaleValue({ locale, value: (ref as JsonObject)[field.name] })
          // Drizzle fills missing hasMany values with empty arrays, including untranslated locales.
          const isEmptyList =
            'hasMany' in field && field.hasMany && Array.isArray(value) && value.length === 0
          hasTranslation ||= value != null && !isEmptyList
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
              inspect({
                data: node.data,
                fields: node.fields,
                isDynamic: isDynamic || !field.editor.getSubFieldSchemas,
              })
              if (hasTranslation && (!checkDynamicEditors || hasDynamicFields)) {
                return true
              }
            }
          }
        }
        return hasTranslation && (!checkDynamicEditors || hasDynamicFields)
      },
      config: req.payload.config,
      fields,
      fillEmpty: false,
      ref: data,
    })
  }

  inspect({ data, fields, isDynamic: false })
  return { hasDynamicFields, hasTranslation }
}
