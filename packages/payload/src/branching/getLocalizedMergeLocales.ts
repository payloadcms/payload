import type { SanitizedCollectionConfig } from '../collections/config/types.js'
import type { Field } from '../fields/config/types.js'
import type { SanitizedGlobalConfig } from '../globals/config/types.js'
import type { JsonObject, PayloadRequest } from '../types/index.js'
import type { EffectiveOperation } from './effectiveOperations.js'

import { cloneValidationData } from '../utilities/cloneValidationRequest.js'
import { hasLocalizedEditorFields } from '../utilities/flattenDataByLocale.js'
import { getLocalizationSource } from '../utilities/getLocalizationSource.js'
import { hasLocalizeStatusEnabled } from '../utilities/getVersionsConfig.js'
import { traverseFields } from '../utilities/traverseFields.js'
import { isolateBranchState } from './resolveBranch.js'

type Entity = Pick<
  SanitizedCollectionConfig | SanitizedGlobalConfig,
  'fields' | 'hasLocalizedFields' | 'versions'
>
const requiresEditorInspection = new WeakMap<Entity, boolean>()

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
    const status = hasLocalizeStatusEnabled(entity) ? data._status : undefined
    if (status && typeof status === 'object') {
      return localization.localeCodes.filter((locale) => Object.hasOwn(status, locale))
    }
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
  req,
}: {
  data: JsonObject
  fields: Field[]
  req: PayloadRequest
}): boolean {
  let hasLocalizedFields = false
  traverseFields({
    callback: ({ field, ref }) => {
      if ('localized' in field && field.localized) {
        hasLocalizedFields = true
      } else if (
        !hasLocalizedFields &&
        field.type === 'richText' &&
        typeof field.editor === 'object' &&
        field.editor.getStoredSubFields &&
        hasLocalizedEditorFields({ config: req.payload.config, editor: field.editor })
      ) {
        const value = (ref as JsonObject)[field.name]
        if (value) {
          for (const node of field.editor.getStoredSubFields({ req, value })) {
            if (hasLocalizedStoredFields({ data: node.data, fields: node.fields, req })) {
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
