import type { Block, Field, FlattenedBlock } from '../fields/config/types.js'
import type { SanitizedConfig } from '../index.js'
import type { JsonObject } from '../types/index.js'

import { fieldAffectsData, fieldShouldBeLocalized, tabHasName } from '../fields/config/types.js'

/**
 * Collects field names at the current data level, recursing through pass-through fields
 * (row, collapsible, unnamed group, unnamed tab) but stopping at named fields.
 */
function collectFlattenedFieldNames(fields: Field[]): Set<string> {
  const names = new Set<string>()
  for (const field of fields) {
    if (fieldAffectsData(field)) {
      names.add(field.name)
    } else if ('fields' in field && Array.isArray(field.fields)) {
      // Pass-through fields (row, collapsible, unnamed group)
      for (const name of collectFlattenedFieldNames(field.fields)) {
        names.add(name)
      }
    } else if (field.type === 'tabs') {
      for (const tab of field.tabs) {
        if (tabHasName(tab)) {
          names.add(tab.name)
        } else {
          for (const name of collectFlattenedFieldNames(tab.fields)) {
            names.add(name)
          }
        }
      }
    }
  }
  return names
}

/**
 * Returns a copy of `existingValue` (a locale-keyed object) keeping only locales
 * that are in `localesToPreserve` (when provided) or all locales (when not provided).
 */
function filterPreservedData(
  existingValue: unknown,
  localesToPreserve: string[] | undefined,
): Record<string, unknown> {
  const existing = existingValue && typeof existingValue === 'object' ? existingValue : {}
  if (!localesToPreserve) {
    return { ...(existing as Record<string, unknown>) }
  }
  const out: Record<string, unknown> = {}
  for (const lc of localesToPreserve) {
    if (lc in (existing as Record<string, unknown>)) {
      out[lc] = (existing as Record<string, unknown>)[lc]
    }
  }
  return out
}

type MergeLocalizedDataArgs = {
  configBlockReferences: SanitizedConfig['blocks']
  dataWithLocales: JsonObject
  docWithLocales: JsonObject
  fields: Field[]
  /**
   * Which locales from `docWithLocales` to retain in the output.
   * When omitted, all locales in `docWithLocales` are preserved (default behaviour).
   * Pass an explicit list (e.g. the currently-published locales) to discard locales
   * that should not be carried forward — for example, when publishing a single locale
   * you want to avoid leaking draft data that was written to the main doc by an earlier
   * create/update with `draft: true`.
   */
  localesToPreserve?: string[]
  localesToUpdate: string[]
  parentIsLocalized?: boolean
}

/**
 * Merges data from dataWithLocales onto docWithLocales for specified locales.
 * For localized fields, merges only the specified locales while preserving others
 * (or only `localesToPreserve` if supplied).
 * For non-localized fields, uses incoming values while preserving existing values when omitted.
 * Returns a new object without mutating the original.
 */
export function mergeLocalizedData({
  configBlockReferences,
  dataWithLocales,
  docWithLocales,
  fields,
  localesToPreserve,
  localesToUpdate,
  parentIsLocalized = false,
}: MergeLocalizedDataArgs): JsonObject {
  if (!docWithLocales || typeof docWithLocales !== 'object') {
    return dataWithLocales || docWithLocales
  }

  const result: JsonObject = { ...docWithLocales }

  for (const field of fields) {
    if (fieldAffectsData(field)) {
      // If the parent is localized, all children are inherently "localized"
      if (parentIsLocalized && dataWithLocales[field.name]) {
        result[field.name] = dataWithLocales[field.name]
        continue
      }

      const fieldIsLocalized = fieldShouldBeLocalized({ field, parentIsLocalized })

      switch (field.type) {
        case 'array': {
          if (field.name in dataWithLocales) {
            const newValue = dataWithLocales[field.name]
            const existingValue = docWithLocales[field.name]

            if (fieldIsLocalized) {
              // If localized, handle locale keys
              if (newValue && typeof newValue === 'object' && !Array.isArray(newValue)) {
                const updatedArray = filterPreservedData(existingValue, localesToPreserve)

                for (const locale of localesToUpdate) {
                  if (locale in newValue) {
                    updatedArray[locale] = newValue[locale]
                  }
                }

                result[field.name] = updatedArray
              } else {
                // Preserve existing value if new value is not a valid object
                result[field.name] = existingValue
              }
            } else if (newValue === null) {
              result[field.name] = null
            } else if (Array.isArray(newValue)) {
              // Non-localized array - still process children for any localized fields
              // Index the existing rows once instead of scanning them for every new row
              const existingById = new Map<unknown, JsonObject>()
              if (Array.isArray(existingValue)) {
                for (const item of existingValue) {
                  if (
                    item &&
                    typeof item === 'object' &&
                    !Array.isArray(item) &&
                    item.id &&
                    !existingById.has(item.id)
                  ) {
                    existingById.set(item.id, item as JsonObject)
                  }
                }
              }
              result[field.name] = newValue.map((newItem: JsonObject) => {
                const existingItem = newItem.id ? (existingById.get(newItem.id) ?? {}) : {}

                return mergeLocalizedData({
                  configBlockReferences,
                  dataWithLocales: newItem,
                  docWithLocales: existingItem,
                  fields: field.fields,
                  localesToPreserve,
                  localesToUpdate,
                  parentIsLocalized,
                })
              })
            }
          }
          break
        }

        case 'blocks': {
          if (field.name in dataWithLocales) {
            const newValue = dataWithLocales[field.name]
            const existingValue = docWithLocales[field.name]

            if (fieldIsLocalized) {
              // If localized, handle locale keys
              if (newValue && typeof newValue === 'object' && !Array.isArray(newValue)) {
                const updatedData = filterPreservedData(existingValue, localesToPreserve)

                for (const locale of localesToUpdate) {
                  if (locale in newValue) {
                    updatedData[locale] = newValue[locale]
                  }
                }

                result[field.name] = updatedData
              } else {
                // Preserve existing value if new value is not a valid object
                result[field.name] = existingValue
              }
            } else if (newValue === null) {
              result[field.name] = null
            } else if (Array.isArray(newValue)) {
              // Non-localized blocks - still process children for any localized fields
              // Index the existing blocks once instead of scanning them for every new block
              const existingBlocks = new Map<unknown, Map<unknown, JsonObject>>()
              if (Array.isArray(existingValue)) {
                for (const item of existingValue) {
                  if (
                    item &&
                    typeof item === 'object' &&
                    !Array.isArray(item) &&
                    item.id &&
                    item.blockType
                  ) {
                    let blocksOfType = existingBlocks.get(item.id)
                    if (!blocksOfType) {
                      blocksOfType = new Map()
                      existingBlocks.set(item.id, blocksOfType)
                    }
                    if (!blocksOfType.has(item.blockType)) {
                      blocksOfType.set(item.blockType, item as JsonObject)
                    }
                  }
                }
              }
              result[field.name] = newValue.map((newBlockData: JsonObject) => {
                const blockOrSlug = field.blocks.find((b) => {
                  const slug = typeof b === 'string' ? b : b.slug
                  return slug === newBlockData.blockType
                })
                const block: Block | FlattenedBlock | undefined =
                  typeof blockOrSlug === 'string'
                    ? configBlockReferences?.find((b) => b.slug === blockOrSlug)
                    : blockOrSlug

                if (block) {
                  const blockData =
                    newBlockData.id && newBlockData.blockType
                      ? (existingBlocks
                          .get(newBlockData.id)
                          ?.get(newBlockData.blockType) ?? {})
                      : {}

                  const merged = mergeLocalizedData({
                    configBlockReferences,
                    dataWithLocales: newBlockData,
                    docWithLocales: blockData,
                    fields: block?.fields || [],
                    localesToPreserve,
                    localesToUpdate,
                    parentIsLocalized,
                  })

                  // blockType, id, blockName are set by Payload internally
                  // and not part of block.fields, so they must be preserved explicitly
                  merged.blockType = newBlockData.blockType
                  merged.id = newBlockData.id
                  merged.blockName = newBlockData.blockName

                  return merged
                }

                return newBlockData
              })
            }
          }
          break
        }

        case 'group': {
          if (fieldAffectsData(field) && field.name) {
            // Named groups create a nested data structure
            if (field.name in dataWithLocales) {
              const newValue = dataWithLocales[field.name]
              const existingValue = docWithLocales[field.name]

              if (fieldIsLocalized) {
                if (newValue && typeof newValue === 'object' && !Array.isArray(newValue)) {
                  const groupData = filterPreservedData(existingValue, localesToPreserve)

                  for (const locale of localesToUpdate) {
                    if (locale in newValue && typeof newValue[locale] === 'object') {
                      groupData[locale] = newValue[locale]
                    }
                  }

                  result[field.name] = groupData
                } else {
                  // Preserve existing value if new value is not a valid object
                  result[field.name] = existingValue
                }
              } else if (typeof newValue === 'object' && !Array.isArray(newValue)) {
                // Non-localized group - still process children for any localized fields
                result[field.name] = mergeLocalizedData({
                  configBlockReferences,
                  dataWithLocales: newValue,
                  docWithLocales: existingValue || {},
                  fields: field.fields,
                  localesToPreserve,
                  localesToUpdate,
                  parentIsLocalized,
                })
              }
            }
          }
          break
        }

        default: {
          // For all other data-affecting fields (text, number, select, etc.)
          if (fieldIsLocalized) {
            if (field.name in dataWithLocales) {
              const newValue = dataWithLocales[field.name]
              const existingValue = docWithLocales[field.name] || {}

              // If localized, handle locale keys
              if (newValue && typeof newValue === 'object' && !Array.isArray(newValue)) {
                const merged = filterPreservedData(existingValue, localesToPreserve)

                for (const locale of localesToUpdate) {
                  if (locale in newValue) {
                    merged[locale] = newValue[locale]
                  }
                }

                result[field.name] = merged
              } else if (parentIsLocalized) {
                // Child of localized parent - replace with new value
                result[field.name] = newValue
              } else {
                // Preserve existing value if new value is not a valid object
                result[field.name] = existingValue
              }
            }
          } else if (parentIsLocalized) {
            result[field.name] = dataWithLocales[field.name]
          } else {
            result[field.name] =
              typeof dataWithLocales[field.name] !== 'undefined'
                ? dataWithLocales[field.name]
                : docWithLocales[field.name]
          }
          break
        }
      }
    } else {
      // Layout-only fields that don't affect data structure
      switch (field.type) {
        case 'collapsible':
        case 'group':
        case 'row': {
          // These pass through the same data level
          const merged = mergeLocalizedData({
            configBlockReferences,
            dataWithLocales,
            docWithLocales,
            fields: field.fields,
            localesToPreserve,
            localesToUpdate,
            parentIsLocalized,
          })
          // Only copy fields that belong to this layout field to avoid overwriting already-processed fields
          const fieldNames = collectFlattenedFieldNames(field.fields)
          for (const name of fieldNames) {
            if (name in merged) {
              result[name] = merged[name]
            }
          }
          break
        }

        case 'tabs': {
          for (const tab of field.tabs) {
            if (tabHasName(tab)) {
              // Named tabs create a nested data structure and can be localized
              const tabIsLocalized = fieldShouldBeLocalized({ field: tab, parentIsLocalized })

              if (tab.name in dataWithLocales) {
                const newValue = dataWithLocales[tab.name]
                const existingValue = docWithLocales[tab.name]

                if (tabIsLocalized) {
                  if (newValue && typeof newValue === 'object' && !Array.isArray(newValue)) {
                    const merged = filterPreservedData(existingValue, localesToPreserve)

                    for (const locale of localesToUpdate) {
                      if (locale in newValue && typeof newValue[locale] === 'object') {
                        merged[locale] = newValue[locale]
                      }
                    }

                    result[tab.name] = merged
                  } else {
                    // Preserve existing value if new value is not a valid object
                    result[tab.name] = existingValue
                  }
                } else if (typeof newValue === 'object' && !Array.isArray(newValue)) {
                  // Non-localized tab - still process children for any localized fields
                  result[tab.name] = mergeLocalizedData({
                    configBlockReferences,
                    dataWithLocales: newValue as JsonObject,
                    docWithLocales: existingValue || {},
                    fields: tab.fields,
                    localesToPreserve,
                    localesToUpdate,
                    parentIsLocalized,
                  })
                }
              }
            } else {
              // Unnamed tabs pass through the same data level
              const merged = mergeLocalizedData({
                configBlockReferences,
                dataWithLocales,
                docWithLocales,
                fields: tab.fields,
                localesToPreserve,
                localesToUpdate,
                parentIsLocalized,
              })
              // Only copy fields that belong to this tab to avoid overwriting already-processed fields
              const tabFieldNames = collectFlattenedFieldNames(tab.fields)
              for (const name of tabFieldNames) {
                if (name in merged) {
                  result[name] = merged[name]
                }
              }
            }
          }
          break
        }
      }
    }
  }

  return result
}
