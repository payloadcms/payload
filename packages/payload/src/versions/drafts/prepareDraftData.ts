import type { SanitizedCollectionConfig } from '../../collections/config/types.js'
import type { Block, Field, Tab } from '../../fields/config/types.js'
import type { SanitizedGlobalConfig } from '../../globals/config/types.js'
import type { TypedFallbackLocale } from '../../index.js'
import type { JsonObject, PayloadRequest } from '../../types/index.js'

import { tabHasName } from '../../fields/config/types.js'
import { afterRead } from '../../fields/hooks/afterRead/index.js'
import { deepCopyObjectSimple } from '../../utilities/deepCopyObject.js'
import { buildAllLocalesPublicationHookDoc } from '../allLocalesPublicationStatus.js'

export function isPlainObject(obj: unknown): obj is Record<string, unknown> {
  return typeof obj === 'object' && obj !== null && !Array.isArray(obj)
}

export function hasDraftStatus(status: unknown): boolean {
  if (typeof status === 'string') {
    return status === 'draft'
  }
  if (typeof status === 'object' && status !== null) {
    return Object.values(status).some((s) => s === 'draft')
  }
  return false
}

export function hasPublishedStatus(status: unknown): boolean {
  if (typeof status === 'string') {
    return status === 'published'
  }
  if (typeof status === 'object' && status !== null) {
    return Object.values(status).some((s) => s === 'published')
  }
  return false
}

export function hasExplicitPublishRequest({
  data,
  publishAllLocales,
}: {
  data?: null | Record<string, unknown>
  publishAllLocales?: boolean
}): boolean {
  return Boolean(publishAllLocales) || hasPublishedStatus(data?._status)
}

export function resolvePostAccessExplicitPublish({
  allLocalesPublicationStatus,
  allowExplicitPublish = true,
  deniedPaths,
  hasAllLocalesPublishArg,
  localizeStatusEnabled,
  requestedExplicitPublish,
  shouldApplyAllLocalesStatusChange,
  statusFieldAccess,
  statusFieldValue,
}: {
  allLocalesPublicationStatus?: 'draft' | 'published'
  allowExplicitPublish?: boolean
  deniedPaths: Set<string>
  hasAllLocalesPublishArg: boolean
  localizeStatusEnabled: boolean
  requestedExplicitPublish: boolean
  shouldApplyAllLocalesStatusChange: boolean
  statusFieldAccess: boolean
  statusFieldValue: unknown
}): boolean {
  if (!allowExplicitPublish || !statusFieldAccess || deniedPaths.has('_status')) {
    return false
  }
  if (!requestedExplicitPublish) {
    return false
  }
  if (localizeStatusEnabled && allLocalesPublicationStatus) {
    return shouldApplyAllLocalesStatusChange
  }
  return hasAllLocalesPublishArg || hasPublishedStatus(statusFieldValue)
}

/**
 * Evaluate field-level `_status` update access before choosing between the pending draft
 * and main document as the update base, preventing unauthorized `_status: 'published'`
 * payloads from switching base selection to a pending draft.
 */
export async function canPublishPendingDraft({
  id,
  allLocalesPublicationStatus,
  collection,
  data,
  docWithLocales,
  fallbackLocale,
  global,
  locale,
  overrideAccess,
  req,
  showHiddenFields,
}: {
  allLocalesPublicationStatus?: 'draft' | 'published'
  collection: null | SanitizedCollectionConfig
  data: Record<string, unknown>
  docWithLocales: JsonObject
  fallbackLocale: TypedFallbackLocale
  global: null | SanitizedGlobalConfig
  id?: number | string
  locale: string
  overrideAccess: boolean
  req: PayloadRequest
  showHiddenFields?: boolean
}): Promise<boolean> {
  if (overrideAccess) {
    return true
  }

  const entity = collection ?? global
  const statusField = entity?.flattenedFields.find((field) => field.name === '_status')
  if (!statusField?.access?.update) {
    return true
  }

  const copiedDoc = deepCopyObjectSimple(docWithLocales)
  const originalDoc = await afterRead({
    collection,
    context: req.context,
    depth: 0,
    doc: copiedDoc,
    draft: false,
    fallbackLocale,
    global,
    locale,
    overrideAccess: true,
    req,
    showHiddenFields: Boolean(showHiddenFields),
  })
  const policyDoc = buildAllLocalesPublicationHookDoc({
    doc: originalDoc,
    docWithLocales,
    status: data._status === allLocalesPublicationStatus ? allLocalesPublicationStatus : undefined,
  })

  if (collection) {
    return Boolean(
      await statusField.access.update({
        id,
        collection,
        data,
        doc: policyDoc,
        req,
        siblingData: data,
      }),
    )
  }

  return Boolean(
    await statusField.access.update({
      data,
      doc: policyDoc,
      global: global!,
      req,
      siblingData: data,
    }),
  )
}

function isObjectRow(item: unknown): item is Record<string, unknown> {
  return typeof item === 'object' && item !== null && !Array.isArray(item)
}

/**
 * Look up a field or named tab definition by name, traversing transparent layout
 * containers (`row`, `collapsible`, unnamed `group`, and unnamed `tabs`).
 */
export function findFieldByName(
  fields: (Field | Tab)[] | undefined,
  name: string,
): Field | Tab | undefined {
  if (!fields) {
    return undefined
  }

  for (const field of fields) {
    if ('name' in field && field.name === name) {
      return field
    }

    if ('type' in field) {
      const isUnnamedGroup = field.type === 'group' && !('name' in field && field.name)
      if (field.type === 'row' || field.type === 'collapsible' || isUnnamedGroup) {
        const found = findFieldByName(field.fields, name)
        if (found) {
          return found
        }
      }

      if (field.type === 'tabs') {
        for (const tab of field.tabs) {
          if (tabHasName(tab)) {
            if (tab.name === name) {
              return tab
            }
          } else {
            const found = findFieldByName(tab.fields, name)
            if (found) {
              return found
            }
          }
        }
      }
    }
  }

  return undefined
}

/**
 * Resolve subfields for an `array` or `blocks` row, looking up block references
 * in `configBlocks` when referenced by slug.
 */
export function resolveRowFields({
  blockType,
  configBlocks,
  fieldConfig,
}: {
  blockType?: unknown
  configBlocks?: Record<string, Block>
  fieldConfig?: Field | Tab
}): (Field | Tab)[] | undefined {
  if (!fieldConfig || !('type' in fieldConfig)) {
    return undefined
  }

  if (fieldConfig.type === 'array') {
    return fieldConfig.fields
  }

  if (
    fieldConfig.type === 'blocks' &&
    'blocks' in fieldConfig &&
    Array.isArray(fieldConfig.blocks)
  ) {
    const matchedBlock = fieldConfig.blocks.find(
      (b) => (typeof b === 'string' ? b : b.slug) === blockType,
    )
    if (!matchedBlock) {
      return undefined
    }
    const resolvedBlock =
      typeof matchedBlock === 'string' ? configBlocks?.[matchedBlock] : matchedBlock
    if (resolvedBlock && typeof resolvedBlock === 'object' && 'fields' in resolvedBlock) {
      return resolvedBlock.fields
    }
  }

  return undefined
}

export function isGroupOrNamedTabField(fieldConfig: Field | Tab | undefined): boolean {
  return Boolean(
    fieldConfig &&
    'fields' in fieldConfig &&
    ('type' in fieldConfig ? fieldConfig.type === 'group' : true),
  )
}

export function isArrayOrBlocksField(fieldConfig: Field | Tab | undefined): boolean {
  return Boolean(
    fieldConfig &&
    'type' in fieldConfig &&
    (fieldConfig.type === 'array' || fieldConfig.type === 'blocks'),
  )
}

export type OmitDeniedFieldsOptions = {
  configBlocks?: Record<string, Block>
  fields?: (Field | Tab)[]
}

function hasDeniedDescendant(deniedPaths: Set<string>, currentPath: string): boolean {
  const prefix = `${currentPath}.`
  for (const deniedPath of deniedPaths) {
    if (deniedPath.startsWith(prefix)) {
      return true
    }
  }
  return false
}

function omitDeniedValue(
  value: unknown,
  deniedPaths: Set<string>,
  currentPath: string,
  fieldConfig?: Field | Tab,
  options?: OmitDeniedFieldsOptions,
): unknown {
  if (Array.isArray(value)) {
    if (options?.fields !== undefined) {
      if (!isArrayOrBlocksField(fieldConfig)) {
        // Leave JSON arrays and primitive/selection arrays completely intact.
        return deepCopyObjectSimple(value)
      }

      // Align with beforeValidate's stripNullRows so row indices match onFieldAccess paths.
      const rows = value.filter(isObjectRow)
      return rows.map((row, index) => {
        const rowFields = resolveRowFields({
          blockType: row.blockType,
          configBlocks: options.configBlocks,
          fieldConfig,
        })
        return omitDeniedFields(row, deniedPaths, `${currentPath}.${index}`, {
          configBlocks: options.configBlocks,
          fields: rowFields,
        })
      })
    }

    // Schema-less fallback: only descend when a denied path targets a child under this array.
    if (!hasDeniedDescendant(deniedPaths, currentPath)) {
      return deepCopyObjectSimple(value)
    }

    const isRowArray = value.some(isObjectRow)
    const rows = isRowArray ? value.filter(isObjectRow) : value
    return rows.map((item, index) =>
      omitDeniedValue(item, deniedPaths, `${currentPath}.${index}`, undefined, options),
    )
  }

  if (
    value &&
    typeof value === 'object' &&
    !(value instanceof Date) &&
    !(value instanceof RegExp)
  ) {
    if (options?.fields !== undefined) {
      if (!isGroupOrNamedTabField(fieldConfig)) {
        // Non-container objects (e.g. json, point, richText, or locale maps on scalars/arrays)
        // must not be traversed as group subfields.
        return deepCopyObjectSimple(value)
      }
      const nestedFields =
        fieldConfig && 'fields' in fieldConfig && Array.isArray(fieldConfig.fields)
          ? fieldConfig.fields
          : undefined
      return omitDeniedFields(value as Record<string, unknown>, deniedPaths, currentPath, {
        configBlocks: options.configBlocks,
        fields: nestedFields,
      })
    }

    return omitDeniedFields(value as Record<string, unknown>, deniedPaths, currentPath, options)
  }

  return value
}

/**
 * Strip fields denied by update access control (using dot-separated paths matching
 * `beforeValidate`'s `onFieldAccess`) while leaving JSON fields and arrays untouched.
 */
export function omitDeniedFields(
  data: Record<string, unknown>,
  deniedPaths: Set<string>,
  parentPath = '',
  options?: OmitDeniedFieldsOptions,
): Record<string, unknown> {
  if (deniedPaths.size === 0) {
    return data
  }

  const result: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(data)) {
    if (key === '__proto__') {
      continue
    }
    const currentPath = parentPath ? `${parentPath}.${key}` : key
    if (deniedPaths.has(currentPath)) {
      continue
    }
    const fieldConfig = findFieldByName(options?.fields, key)
    result[key] = omitDeniedValue(value, deniedPaths, currentPath, fieldConfig, options)
  }
  return result
}

function getProcessedArrayRow({
  processedRows,
  rowIndex,
  sameLength,
  submittedRow,
}: {
  processedRows: unknown[]
  rowIndex: number
  sameLength: boolean
  submittedRow: Record<string, unknown>
}): Record<string, unknown> | undefined {
  if (sameLength) {
    const candidate = processedRows[rowIndex]
    return isPlainObject(candidate) ? candidate : undefined
  }

  if ('id' in submittedRow && submittedRow.id !== undefined) {
    const matched = processedRows.find((item) => isPlainObject(item) && item.id === submittedRow.id)
    if (isPlainObject(matched)) {
      return matched
    }
  }

  return undefined
}

/**
 * Build a draft patch from submitted keys paired with permitted, hook-processed values
 * captured from `beforeChange`'s `onDataProcessed`. Unsubmitted fields keep their existing
 * pending-draft values instead of copying published fallbacks.
 */
export function prepareDraftData({
  configBlocks,
  deniedPaths,
  fields,
  incomingData,
  locale,
  parentIsLocalized = false,
  parentPath = '',
  processedData,
}: {
  configBlocks?: Record<string, Block>
  deniedPaths: Set<string>
  fields: (Field | Tab)[]
  incomingData: Record<string, unknown>
  locale?: string
  parentIsLocalized?: boolean
  parentPath?: string
  processedData: Record<string, unknown>
}): JsonObject {
  const result: JsonObject = {}

  for (const [key, submittedValue] of Object.entries(incomingData)) {
    if (key === '__proto__') {
      continue
    }

    const currentPath = parentPath ? `${parentPath}.${key}` : key
    if (deniedPaths.has(currentPath)) {
      continue
    }

    if (!Object.prototype.hasOwnProperty.call(processedData, key)) {
      continue
    }

    const processedValue = processedData[key]
    if (processedValue === undefined && submittedValue === undefined) {
      continue
    }

    const fieldConfig = findFieldByName(fields, key)
    const isLocalized = Boolean(
      fieldConfig && 'localized' in fieldConfig && fieldConfig.localized && !parentIsLocalized,
    )
    const nextParentIsLocalized = parentIsLocalized || isLocalized
    const isGroup = Boolean(
      fieldConfig &&
      'fields' in fieldConfig &&
      ('type' in fieldConfig ? fieldConfig.type === 'group' : true),
    )
    const nestedFields =
      fieldConfig && 'fields' in fieldConfig && Array.isArray(fieldConfig.fields)
        ? fieldConfig.fields
        : undefined

    if (isLocalized && (!locale || locale === 'all') && isPlainObject(submittedValue)) {
      if (isPlainObject(processedValue)) {
        const localeEntries: Record<string, unknown> = {}
        for (const loc of Object.keys(submittedValue)) {
          if (loc === '__proto__') {
            continue
          }
          if (Object.prototype.hasOwnProperty.call(processedValue, loc)) {
            localeEntries[loc] = deepCopyObjectSimple(processedValue[loc])
          }
        }
        result[key] = localeEntries
      }
      continue
    }

    if (isGroup && isPlainObject(submittedValue)) {
      if (isPlainObject(processedValue)) {
        result[key] = prepareDraftData({
          configBlocks,
          deniedPaths,
          fields: nestedFields ?? [],
          incomingData: submittedValue,
          locale,
          parentIsLocalized: nextParentIsLocalized,
          parentPath: currentPath,
          processedData: processedValue,
        })
      }
      continue
    }

    if (isArrayOrBlocksField(fieldConfig) && Array.isArray(submittedValue)) {
      if (!Array.isArray(processedValue)) {
        continue
      }

      // beforeValidate strips non-object rows via stripNullRows, shifting indices accordingly.
      const validSubmittedRows = submittedValue.filter(isObjectRow)
      const sameLength = processedValue.length === validSubmittedRows.length

      if (sameLength) {
        result[key] = validSubmittedRows.map((submittedRow, rowIndex) => {
          const processedRow = getProcessedArrayRow({
            processedRows: processedValue,
            rowIndex,
            sameLength: true,
            submittedRow,
          })
          if (!processedRow) {
            return omitDeniedFields(submittedRow, deniedPaths, `${currentPath}.${rowIndex}`, {
              configBlocks,
              fields: resolveRowFields({
                blockType: submittedRow.blockType,
                configBlocks,
                fieldConfig,
              }),
            })
          }
          const rowFields = resolveRowFields({
            blockType: processedRow.blockType ?? submittedRow.blockType,
            configBlocks,
            fieldConfig,
          })
          return prepareDraftData({
            configBlocks,
            deniedPaths,
            fields: rowFields ?? [],
            incomingData: submittedRow,
            locale,
            parentIsLocalized: nextParentIsLocalized,
            parentPath: `${currentPath}.${rowIndex}`,
            processedData: processedRow,
          })
        })
      } else {
        // Hooks modified the row count; preserve submitted key masking on matching rows and omit
        // any denied paths on hook-generated rows.
        result[key] = processedValue.map((processedRow, rowIndex) => {
          if (!isPlainObject(processedRow)) {
            return processedRow
          }
          const rowFields = resolveRowFields({
            blockType: processedRow.blockType,
            configBlocks,
            fieldConfig,
          })
          const submittedRow =
            'id' in processedRow && processedRow.id !== undefined
              ? validSubmittedRows.find((item) => item.id === processedRow.id)
              : undefined
          if (submittedRow) {
            return prepareDraftData({
              configBlocks,
              deniedPaths,
              fields: rowFields ?? [],
              incomingData: submittedRow,
              locale,
              parentIsLocalized: nextParentIsLocalized,
              parentPath: `${currentPath}.${rowIndex}`,
              processedData: processedRow,
            })
          }
          return omitDeniedFields(processedRow, deniedPaths, `${currentPath}.${rowIndex}`, {
            configBlocks,
            fields: rowFields,
          })
        })
      }
      continue
    }

    result[key] = deepCopyObjectSimple(processedValue)
  }

  return result
}
