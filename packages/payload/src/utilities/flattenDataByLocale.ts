import type { Field, Tab } from '../fields/config/types.js'
import type { SanitizedConfig } from '../index.js'
import type { JsonObject } from '../types/index.js'

import { fieldShouldBeLocalized } from '../fields/config/types.js'
import { deepCopyObjectSimple } from './deepCopyObject.js'

type Args = {
  configBlockReferences: SanitizedConfig['blocks']
  docWithLocales: JsonObject
  fields: Field[]
  locale: string
  parentIsLocalized?: boolean
}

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

function getLocaleValue({ locale, value }: { locale: string; value: unknown }): unknown {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return (value as Record<string, unknown>)[locale]
  }

  return value
}
