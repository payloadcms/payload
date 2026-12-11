import type { HierarchyConfig } from './types.js'

import { getHierarchyFieldName } from './constants.js'

/**
 * Builds hierarchy config from folders preset.
 * Applies folder defaults: allowHasMany: false, useHeaderButton: true
 */
export function buildFoldersHierarchy({
  slug,
  config,
}: {
  config: HierarchyConfig
  slug: string
}): HierarchyConfig {
  const parentFieldName = config.parentFieldName ?? getHierarchyFieldName(slug)

  return {
    ...config,
    admin: {
      ...config.admin,
      useHeaderButton: config.admin?.useHeaderButton ?? true,
    },
    allowHasMany: false, // Enforced for folders
    parentFieldName,
  }
}

/**
 * Builds hierarchy config from tags preset.
 * Applies tag defaults: allowHasMany: true
 */
export function buildTagsHierarchy({
  slug,
  config,
}: {
  config: HierarchyConfig
  slug: string
}): HierarchyConfig {
  const parentFieldName = config.parentFieldName ?? getHierarchyFieldName(slug)

  return {
    ...config,
    allowHasMany: config.allowHasMany ?? true, // Default true, can override
    parentFieldName,
  }
}
