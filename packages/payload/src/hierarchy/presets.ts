import type { FoldersConfig, TagsConfig } from '../collections/config/types.js'
import type { HierarchyConfig } from './types.js'

import { getHierarchyFieldName } from './constants.js'

/**
 * Builds hierarchy config from folders preset.
 * Applies folder defaults: allowHasMany: false, useHeaderButton: true
 */
export function buildFoldersHierarchy(config: FoldersConfig | true, slug: string): HierarchyConfig {
  const options = config === true ? {} : config

  const parentFieldName = options.parentFieldName ?? getHierarchyFieldName(slug)

  return {
    ...options,
    admin: {
      ...options.admin,
      useHeaderButton: options.admin?.useHeaderButton ?? true,
    },
    allowHasMany: false, // Enforced for folders
    parentFieldName,
  }
}

/**
 * Builds hierarchy config from tags preset.
 * Applies tag defaults: allowHasMany: true
 */
export function buildTagsHierarchy(config: TagsConfig | true, slug: string): HierarchyConfig {
  const options = config === true ? {} : config

  const parentFieldName = options.parentFieldName ?? getHierarchyFieldName(slug)

  return {
    ...options,
    allowHasMany: options.allowHasMany ?? true, // Default true, can override
    parentFieldName,
  }
}
