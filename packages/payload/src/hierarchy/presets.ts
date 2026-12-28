import type { FoldersConfig, NestedDocsConfig, TagsConfig } from '../collections/config/types.js'
import type { HierarchyConfig } from './types.js'

import { getHierarchyFieldName } from './constants.js'

export function buildNestedDocsHierarchy({
  config,
}: {
  config: NestedDocsConfig | true
}): HierarchyConfig {
  const options = config === true ? {} : config

  return {
    ...options,
    admin: { injectSidebarTab: false, useHeaderButton: false },
    allowHasMany: false,
    parentFieldName: options.parentFieldName ?? '_h_parent_document',
  }
}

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
