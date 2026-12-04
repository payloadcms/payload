import type { SanitizedCollectionConfig } from '../collections/config/types.js'
import type { Block, Field, Tab } from '../fields/config/types.js'
import type { SanitizedGlobalConfig } from '../globals/config/types.js'
import type { CreateGlobalVersionArgs, CreateVersionArgs, Payload } from '../index.js'
import type { JsonObject, PayloadRequest, SelectType } from '../types/index.js'

import { deepCopyObjectSimple } from '../index.js'
import { assertNoValidationWrite } from '../utilities/assertNoValidationWrite.js'
import {
  getVersionsMax,
  hasDraftsEnabled,
  hasLocalizeStatusEnabled,
} from '../utilities/getVersionsConfig.js'
import { sanitizeInternalFields } from '../utilities/sanitizeInternalFields.js'
import { getQueryDraftsSelect } from './drafts/getQueryDraftsSelect.js'
import {
  findFieldByName,
  hasDraftStatus,
  hasPublishedStatus,
  isArrayOrBlocksField,
  isGroupOrNamedTabField,
  isPlainObject,
  resolveRowFields,
} from './drafts/prepareDraftData.js'
import { enforceMaxVersions } from './enforceMaxVersions.js'
import { getLatestCollectionVersion } from './getLatestCollectionVersion.js'
import { getLatestGlobalVersion } from './getLatestGlobalVersion.js'
import { updateLatestVersion } from './updateLatestVersion.js'

const SYSTEM_FIELDS = new Set(['_id', '_status', 'createdAt', 'id', 'updatedAt'])

function mergeArrayRows({
  configBlocks,
  depth,
  existingArray,
  fieldConfig,
  incomingArray,
  locale,
  localeCodes,
  parentIsLocalized,
}: {
  configBlocks?: Record<string, Block>
  depth: number
  existingArray: unknown
  fieldConfig: Field | Tab
  incomingArray: unknown[]
  locale?: string
  localeCodes?: string[]
  parentIsLocalized: boolean
}): unknown[] {
  const existing = Array.isArray(existingArray) ? existingArray : []

  return incomingArray.map((incomingItem) => {
    if (!isPlainObject(incomingItem)) {
      return incomingItem
    }

    const existingItem =
      'id' in incomingItem && incomingItem.id
        ? existing.find(
            (item) => isPlainObject(item) && 'id' in item && item.id === incomingItem.id,
          )
        : undefined
    const rowFields = resolveRowFields({
      blockType:
        incomingItem.blockType ??
        (isPlainObject(existingItem) ? existingItem.blockType : undefined),
      configBlocks,
      fieldConfig,
    })

    const targetRow: Record<string, unknown> = isPlainObject(existingItem)
      ? deepCopyObjectSimple(existingItem)
      : {}

    mergeDraftData({
      configBlocks,
      depth: depth + 1,
      fields: rowFields,
      incoming: incomingItem,
      locale,
      localeCodes,
      parentIsLocalized,
      target: targetRow,
    })

    return targetRow
  })
}

export function mergeDraftData({
  configBlocks,
  depth = 0,
  fields,
  incoming,
  locale,
  localeCodes,
  parentIsLocalized = false,
  target,
}: {
  configBlocks?: Record<string, Block>
  depth?: number
  fields?: (Field | Tab)[]
  incoming: Record<string, unknown>
  locale?: string
  localeCodes?: string[]
  parentIsLocalized?: boolean
  target: Record<string, unknown>
}): void {
  for (const [key, value] of Object.entries(incoming)) {
    if (key === '__proto__') {
      continue
    }
    if (depth === 0 && SYSTEM_FIELDS.has(key)) {
      continue
    }

    const fieldConfig = findFieldByName(fields, key)
    const isLocalized = Boolean(
      fieldConfig && 'localized' in fieldConfig && fieldConfig.localized && !parentIsLocalized,
    )
    const nextParentIsLocalized = parentIsLocalized || isLocalized
    const isGroup = isGroupOrNamedTabField(fieldConfig)
    const nestedFields =
      fieldConfig && 'fields' in fieldConfig && Array.isArray(fieldConfig.fields)
        ? fieldConfig.fields
        : undefined
    const isArrayOrBlocks = isArrayOrBlocksField(fieldConfig)

    if (isLocalized) {
      if (locale && locale !== 'all') {
        if (!isPlainObject(target[key])) {
          target[key] = {}
        }
        const targetByLocale = target[key] as Record<string, unknown>
        const existingLocaleVal = targetByLocale[locale]
        if (isGroup && isPlainObject(value)) {
          const nextLocaleTarget = isPlainObject(existingLocaleVal) ? existingLocaleVal : {}
          targetByLocale[locale] = nextLocaleTarget
          mergeDraftData({
            configBlocks,
            depth: depth + 1,
            fields: nestedFields,
            incoming: value,
            locale,
            localeCodes,
            parentIsLocalized: nextParentIsLocalized,
            target: nextLocaleTarget,
          })
        } else if (isArrayOrBlocks && fieldConfig && Array.isArray(value)) {
          targetByLocale[locale] = mergeArrayRows({
            configBlocks,
            depth,
            existingArray: existingLocaleVal,
            fieldConfig,
            incomingArray: value,
            locale,
            localeCodes,
            parentIsLocalized: nextParentIsLocalized,
          })
        } else {
          targetByLocale[locale] = value
        }
      } else if (isPlainObject(value)) {
        if (!isPlainObject(target[key])) {
          target[key] = {}
        }
        const targetByLocale = target[key] as Record<string, unknown>
        for (const [loc, locVal] of Object.entries(value)) {
          if (loc === '__proto__') {
            continue
          }
          const targetLocaleVal = targetByLocale[loc]
          if (isGroup && isPlainObject(locVal)) {
            const nextLocaleTarget = isPlainObject(targetLocaleVal) ? targetLocaleVal : {}
            targetByLocale[loc] = nextLocaleTarget
            mergeDraftData({
              configBlocks,
              depth: depth + 1,
              fields: nestedFields,
              incoming: locVal,
              locale: loc,
              localeCodes,
              parentIsLocalized: nextParentIsLocalized,
              target: nextLocaleTarget,
            })
          } else if (isArrayOrBlocks && fieldConfig && Array.isArray(locVal)) {
            targetByLocale[loc] = mergeArrayRows({
              configBlocks,
              depth,
              existingArray: targetLocaleVal,
              fieldConfig,
              incomingArray: locVal,
              locale: loc,
              localeCodes,
              parentIsLocalized: nextParentIsLocalized,
            })
          } else {
            targetByLocale[loc] = locVal
          }
        }
      } else {
        target[key] = value
      }
    } else if (isGroup && isPlainObject(value)) {
      if (!isPlainObject(target[key])) {
        target[key] = {}
      }
      mergeDraftData({
        configBlocks,
        depth: depth + 1,
        fields: nestedFields,
        incoming: value,
        locale,
        localeCodes,
        parentIsLocalized: nextParentIsLocalized,
        target: target[key] as Record<string, unknown>,
      })
    } else if (isArrayOrBlocks && fieldConfig && Array.isArray(value)) {
      target[key] = mergeArrayRows({
        configBlocks,
        depth,
        existingArray: target[key],
        fieldConfig,
        incomingArray: value,
        locale,
        localeCodes,
        parentIsLocalized: nextParentIsLocalized,
      })
    } else {
      target[key] = value
    }
  }
}

type Args<T extends JsonObject = JsonObject> = {
  autosave?: boolean
  collection?: SanitizedCollectionConfig
  docWithLocales: T
  draft?: boolean
  draftData?: JsonObject
  global?: SanitizedGlobalConfig
  id?: number | string
  operation?: 'create' | 'restoreVersion' | 'update'
  payload: Payload
  publish?: boolean
  req?: PayloadRequest
  returning?: boolean
  select?: SelectType
  unpublish?: boolean
}

export async function saveVersion<TData extends JsonObject = JsonObject>(
  args: { returning: false } & Args<TData>,
): Promise<null>
export async function saveVersion<TData extends JsonObject = JsonObject>(
  args: { returning: true } & Args<TData>,
): Promise<JsonObject>
export async function saveVersion<TData extends JsonObject = JsonObject>(
  args: Omit<Args<TData>, 'returning'>,
): Promise<JsonObject>
export async function saveVersion<TData extends JsonObject = JsonObject>({
  id,
  autosave,
  collection,
  docWithLocales,
  draft,
  draftData,
  global,
  operation,
  payload,
  publish,
  req,
  returning,
  select,
  unpublish,
}: Args<TData>): Promise<JsonObject | null> {
  assertNoValidationWrite(req)

  let result: JsonObject | undefined
  let createdNewVersion = false
  const now = new Date().toISOString()
  const versionData: {
    _status?: 'draft'
    updatedAt?: string
  } & TData = deepCopyObjectSimple(docWithLocales)

  if ((collection?.timestamps || global) && draft) {
    versionData.updatedAt = now
  }

  if (versionData._id) {
    delete versionData._id
  }

  // When localizeStatus is enabled, _status must be stored as a localized object.
  // Callers like restoreVersion set it as a plain string — expand it here.
  const entity = collection ?? global
  if (
    entity &&
    payload.config.localization &&
    hasLocalizeStatusEnabled(entity) &&
    typeof versionData._status === 'string'
  ) {
    const status = versionData._status
    ;(versionData as JsonObject)._status = Object.fromEntries(
      payload.config.localization.localeCodes.map((code) => [code, status]),
    )
  }

  const isNonDraftWithDrafts =
    operation === 'update' &&
    !draft &&
    !publish &&
    Boolean(entity && hasDraftsEnabled(entity)) &&
    hasPublishedStatus(versionData._status)

  try {
    if (unpublish || (autosave && !isNonDraftWithDrafts)) {
      result = await updateLatestVersion({
        id,
        collection,
        global,
        now,
        payload,
        req,
        shouldUpdate: autosave
          ? (v) => {
              if (!('autosave' in v && v.autosave === true)) {
                return false
              }
              if (isNonDraftWithDrafts) {
                const status = (v as { version?: { _status?: unknown } })?.version?._status
                if (hasDraftStatus(status)) {
                  return false
                }
              }
              return true
            }
          : undefined,
        versionData,
      })
    }

    if (!result) {
      createdNewVersion = true

      let latest = true
      let hasPendingDraftBeforeCreate = false

      if (isNonDraftWithDrafts) {
        const unlocalizedReq = req ? ({ ...req, locale: undefined } as PayloadRequest) : undefined
        if (collection && id !== undefined) {
          const latestDoc = await getLatestCollectionVersion({
            id,
            config: collection,
            payload,
            query: { collection: collection.slug, locale: 'all', where: { id: { equals: id } } },
            req: unlocalizedReq,
          })
          if (hasDraftStatus(latestDoc?._status)) {
            latest = false
            hasPendingDraftBeforeCreate = true
          }
        } else if (global) {
          const { global: latestDoc } = await getLatestGlobalVersion({
            slug: global.slug,
            config: global,
            locale: 'all',
            payload,
            req: unlocalizedReq,
            where: {},
          })
          if (hasDraftStatus(latestDoc?._status)) {
            latest = false
            hasPendingDraftBeforeCreate = true
          }
        }
      }

      const createVersionArgs = {
        autosave: Boolean(autosave),
        collectionSlug: undefined as string | undefined,
        createdAt: operation === 'restoreVersion' ? versionData.createdAt : now,
        globalSlug: undefined as string | undefined,
        latest,
        parent: collection ? id : undefined,
        req,
        returning,
        select: getQueryDraftsSelect({ select }),
        updatedAt: now,
        versionData,
      }

      if (collection) {
        createVersionArgs.collectionSlug = collection.slug
        result = await payload.db.createVersion(createVersionArgs as CreateVersionArgs)
      }

      if (global) {
        createVersionArgs.globalSlug = global.slug
        result = await payload.db.createGlobalVersion(createVersionArgs as CreateGlobalVersionArgs)
      }

      if (hasPendingDraftBeforeCreate) {
        // Re-read the active latest version so a concurrent publish between reads prevents
        // resurrecting a stale draft as latest.
        let currentPendingDraft: JsonObject | undefined
        const unlocalizedReq = req ? ({ ...req, locale: undefined } as PayloadRequest) : undefined
        if (collection && id !== undefined) {
          const currentLatest = await getLatestCollectionVersion({
            id,
            config: collection,
            payload,
            query: { collection: collection.slug, locale: 'all', where: { id: { equals: id } } },
            req: unlocalizedReq,
          })
          if (currentLatest && hasDraftStatus(currentLatest._status)) {
            currentPendingDraft = currentLatest
          }
        } else if (global) {
          const { global: currentLatest } = await getLatestGlobalVersion({
            slug: global.slug,
            config: global,
            locale: 'all',
            payload,
            req: unlocalizedReq,
            where: {},
          })
          if (
            currentLatest &&
            Object.keys(currentLatest).length > 0 &&
            hasDraftStatus(currentLatest._status)
          ) {
            currentPendingDraft = currentLatest as JsonObject
          }
        }

        if (currentPendingDraft) {
          const updatedPendingDraftData: JsonObject = deepCopyObjectSimple(currentPendingDraft)

          if (draftData && typeof draftData === 'object') {
            const localeCodes = payload.config.localization
              ? payload.config.localization.localeCodes
              : undefined

            mergeDraftData({
              configBlocks: payload.blocks,
              fields: entity?.fields,
              incoming: draftData,
              locale: req?.locale || undefined,
              localeCodes,
              target: updatedPendingDraftData,
            })
          }

          if (updatedPendingDraftData._id) {
            delete updatedPendingDraftData._id
          }

          const draftCreateArgs = {
            autosave: false,
            collectionSlug: collection?.slug,
            createdAt: now,
            globalSlug: global?.slug,
            latest: true,
            parent: collection ? id : undefined,
            req,
            returning: false,
            select: undefined,
            updatedAt: now,
            versionData: updatedPendingDraftData,
          }

          if (collection) {
            await payload.db.createVersion(draftCreateArgs as CreateVersionArgs)
          } else if (global) {
            await payload.db.createGlobalVersion(draftCreateArgs as CreateGlobalVersionArgs)
          }
        }
      }
    }
  } catch (err) {
    let errorMessage: string | undefined

    if (collection) {
      errorMessage = `There was an error while saving a version for the ${typeof collection.labels.singular === 'string' ? collection.labels.singular : collection.slug} with ID ${id}.`
    }
    if (global) {
      errorMessage = `There was an error while saving a version for the global ${typeof global.label === 'string' ? global.label : global.slug}.`
    }
    payload.logger.error({ err, msg: errorMessage })
    throw err
  }

  const max = getVersionsMax(collection || global!)

  if (createdNewVersion && max > 0) {
    await enforceMaxVersions({
      id,
      collection,
      global,
      max,
      payload,
      req,
    })
  }
  if (returning === false) {
    return null
  }

  let createdVersion = (result as any).version

  createdVersion = sanitizeInternalFields(createdVersion)
  createdVersion.id = (result as any).parent

  return createdVersion
}
