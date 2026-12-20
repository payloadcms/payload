import type { CollectionConfig } from '../collections/config/types.js'
import type { Config } from '../config/types.js'
import type { GlobalConfig } from '../globals/config/types.js'
import type { Autosave, SanitizedDrafts } from '../versions/types.js'

import { versionDefaults } from '../versions/defaults.js'

type EntityConfig = Pick<CollectionConfig | GlobalConfig, 'versions'>

/**
 * Resolve `versions.drafts.localizeStatus`, auto-enabling per-locale `_status` when
 * localization is configured and localized fields exist unless explicitly configured.
 */
export const resolveDraftLocalizeStatus = ({
  drafts,
  hasLocalizedFields,
  localization,
}: {
  drafts: Pick<SanitizedDrafts, 'localizeStatus'>
  hasLocalizedFields: boolean
  localization: Config['localization']
}): boolean => Boolean(localization) && (drafts.localizeStatus ?? hasLocalizedFields)

/**
 * Check if an entity has versions enabled at all
 */
export const hasVersionsEnabled = (config: EntityConfig): boolean => {
  return Boolean(config?.versions)
}

/**
 * Check if an entity has drafts enabled
 */
export const hasDraftsEnabled = (config: EntityConfig): boolean => {
  return Boolean(config?.versions && typeof config.versions === 'object' && config.versions.drafts)
}

/**
 * Check if an entity has localized status enabled
 */
export const hasLocalizeStatusEnabled = (config: EntityConfig): boolean => {
  return Boolean(
    config?.versions &&
    typeof config.versions === 'object' &&
    config.versions.drafts &&
    typeof config.versions.drafts === 'object' &&
    (config.versions.drafts as SanitizedDrafts).localizeStatus,
  )
}

/**
 * Check if an entity has autosave enabled
 */
export const hasAutosaveEnabled = (
  config: EntityConfig,
): config is {
  versions: {
    drafts: { autosave: Autosave | false }
  }
} & EntityConfig => {
  return Boolean(
    config?.versions &&
    typeof config.versions === 'object' &&
    config.versions.drafts &&
    typeof config.versions.drafts === 'object' &&
    config.versions.drafts.autosave,
  )
}

/**
 * Check if an entity has validate drafts enabled
 */
export const hasDraftValidationEnabled = (config: EntityConfig): boolean => {
  return Boolean(
    config?.versions &&
    typeof config.versions === 'object' &&
    config.versions.drafts &&
    typeof config.versions.drafts === 'object' &&
    config.versions.drafts.validate,
  )
}

export const hasScheduledPublishEnabled = (
  config: EntityConfig,
): config is {
  versions: {
    drafts: { schedulePublish: SanitizedDrafts['schedulePublish'] }
  }
} & EntityConfig => {
  return Boolean(
    config?.versions &&
    typeof config.versions === 'object' &&
    config.versions.drafts &&
    typeof config.versions.drafts === 'object' &&
    config.versions.drafts.schedulePublish,
  )
}

/**
 * Get the maximum number of versions to keep for an entity
 * Returns maxPerDoc for collections or max for globals
 */
export const getVersionsMax = (config: EntityConfig): number => {
  if (!config?.versions || typeof config.versions !== 'object') {
    return 0
  }
  // Collections have maxPerDoc, globals have max
  if ('maxPerDoc' in config.versions) {
    return config.versions.maxPerDoc ?? 100
  }
  if ('max' in config.versions) {
    return config.versions.max ?? 100
  }
  return 0
}

export const getAutosaveInterval = (config: EntityConfig): number => {
  let interval = versionDefaults.autosaveInterval
  if (
    config?.versions &&
    typeof config.versions === 'object' &&
    config.versions.drafts &&
    typeof config.versions.drafts === 'object' &&
    config.versions.drafts.autosave &&
    typeof config.versions.drafts.autosave === 'object'
  ) {
    interval = config.versions.drafts.autosave.interval ?? versionDefaults.autosaveInterval
  }
  return interval
}
