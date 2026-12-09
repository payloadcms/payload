import type { RichTextAdapter } from '../admin/RichText.js'
import type { Field, Tab } from '../fields/config/types.js'
import type { SanitizedConfig } from '../index.js'
import type { JsonObject, PayloadRequest } from '../types/index.js'

import { fieldShouldBeLocalized } from '../fields/config/types.js'
import { deepCopyObjectSimple } from './deepCopyObject.js'
import { getLocalizationSource } from './getLocalizationSource.js'

type Args = {
  configBlockReferences: SanitizedConfig['blocks']
  docWithLocales: JsonObject
  fields: Field[]
  locale: string
  parentIsLocalized?: boolean
  req?: PayloadRequest
}

const localizedEditorFieldsByConfig = new WeakMap<
  SanitizedConfig,
  WeakMap<RichTextAdapter, boolean>
>()

/**
 * Returns a copy of locale-keyed data flattened to one locale and converts field storage
 * representations needed by validators, without running after-read hooks, access control,
 * sanitization, or population.
 */
export function flattenDataByLocale(args: Args): JsonObject {
  return deepCopyObjectSimple(projectDataByLocale(args))
}

/** Read-only locale view. Unchanged values, including rich text, share storage with the source. */
export function projectDataByLocale({
  configBlockReferences,
  docWithLocales,
  fields,
  locale,
  parentIsLocalized = false,
  req,
}: Args): JsonObject {
  function project(
    source: JsonObject,
    fields: (Field | Tab)[],
    parentIsLocalized: boolean,
    result = source,
  ): JsonObject {
    for (const field of fields) {
      if ('type' in field && field.type === 'ui') {
        continue
      }
      if (!('name' in field) || !field.name) {
        if ('fields' in field) {
          result = project(source, field.fields, parentIsLocalized, result)
        } else if ('tabs' in field) {
          result = project(source, field.tabs, parentIsLocalized, result)
        }
        continue
      }
      const original = source[field.name]
      const isLocalized = parentIsLocalized || Boolean(field.localized)
      let value = fieldShouldBeLocalized({ field, parentIsLocalized })
        ? getLocaleValue({ locale, value: original })
        : original

      if ('type' in field && (field.type === 'array' || field.type === 'blocks')) {
        if (Array.isArray(value)) {
          let rows = value
          for (const [i, row] of value.entries()) {
            if (!row || typeof row !== 'object') {
              continue
            }
            const block =
              field.type === 'blocks'
                ? field.blocks.find(
                    (block) => (typeof block === 'string' ? block : block.slug) === row.blockType,
                  )
                : undefined
            const rowFields =
              field.type === 'array'
                ? field.fields
                : (typeof block === 'string'
                    ? configBlockReferences?.find(({ slug }) => slug === block)
                    : block
                  )?.fields
            if (!rowFields) {
              continue
            }
            const projected = project(row, rowFields, isLocalized)
            if (projected !== row) {
              if (rows === value) {
                rows = value.slice()
              }
              rows[i] = projected
            }
          }
          value = rows
        }
      } else if (
        'type' in field &&
        field.type === 'richText' &&
        !isLocalized &&
        req &&
        typeof field.editor === 'object' &&
        field.editor?.getStoredSubFields
      ) {
        value = projectStoredRichTextByLocale({ editor: field.editor, locale, req, value })
      } else if ('fields' in field && value && typeof value === 'object' && !Array.isArray(value)) {
        value = project(value, field.fields, isLocalized)
      } else if ('type' in field && field.type === 'point') {
        value = Array.isArray(value)
          ? value
          : Array.isArray(value?.coordinates) && value.coordinates.length === 2
            ? value.coordinates
            : undefined
      }
      if (value !== original) {
        if (result === source) {
          result = { ...source }
        }
        result[field.name] = value
      }
    }
    return result
  }

  return project(docWithLocales, fields, parentIsLocalized)
}

/** Flatten localized node fields while retaining the editor's serialized structure. */
export function projectStoredRichTextByLocale({
  editor,
  locale,
  req,
  value,
}: {
  editor: RichTextAdapter
  locale: string
  req: PayloadRequest
  value: JsonObject | null | undefined
}): JsonObject | null | undefined {
  if (
    !value ||
    !editor.getStoredSubFields ||
    !hasLocalizedEditorFields({ config: req.payload.config, editor })
  ) {
    return value
  }
  const replacements = new Map<JsonObject, JsonObject>()
  for (const { data, fields } of editor.getStoredSubFields({ req, value })) {
    const projected = projectDataByLocale({
      configBlockReferences: req.payload.config.blocks,
      docWithLocales: data,
      fields,
      locale,
      req,
    })
    if (projected !== data) {
      replacements.set(data, projected)
    }
  }
  if (!replacements.size) {
    return value
  }

  function replaceNodeData(source: JsonObject): JsonObject {
    const projected = replacements.get(source) ?? source
    let result = projected
    for (const [key, child] of Object.entries(projected)) {
      if (child && typeof child === 'object') {
        const replaced = replaceNodeData(child)
        if (replaced !== child) {
          if (result === projected) {
            result = Array.isArray(projected) ? projected.slice() : { ...projected }
          }
          result[key] = replaced
        }
      }
    }
    return result
  }
  return replaceNodeData(value)
}

function hasLocalizedEditorFields({
  config,
  editor,
}: {
  config: SanitizedConfig
  editor: RichTextAdapter
}): boolean {
  if (!editor.getSubFieldSchemas) {
    return true
  }
  let localizedEditorFields = localizedEditorFieldsByConfig.get(config)
  if (!localizedEditorFields) {
    localizedEditorFields = new WeakMap()
    localizedEditorFieldsByConfig.set(config, localizedEditorFields)
  }
  const cached = localizedEditorFields.get(editor)
  if (cached !== undefined) {
    return cached
  }
  for (const fields of editor.getSubFieldSchemas()) {
    if (getLocalizationSource({ blocks: config.blocks, fields })) {
      localizedEditorFields.set(editor, true)
      return true
    }
  }
  localizedEditorFields.set(editor, false)
  return false
}

function getLocaleValue({ locale, value }: { locale: string; value: unknown }): unknown {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return (value as Record<string, unknown>)[locale]
  }

  return value
}
