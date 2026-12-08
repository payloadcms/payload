import type { HierarchyConfig } from './types.js'

import { getHierarchyFieldName } from './constants.js'

/**
 * Builds hierarchy config from folders preset.
 * Applies folder defaults: allowHasMany: false, FolderIcon, useHeaderButton: true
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
      components: {
        Icon: {
          clientProps: { color: 'muted' },
          path: '@payloadcms/ui#FolderIcon',
        },
        ...config.admin?.components,
      },
      useHeaderButton: config.admin?.useHeaderButton ?? true,
    },
    allowHasMany: false, // Enforced for folders
    parentFieldName,
  }
}

/**
 * Builds hierarchy config from tags preset.
 * Applies tag defaults: allowHasMany: true, TagIcon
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
    admin: {
      ...config.admin,
      components: {
        Icon: {
          clientProps: { color: 'muted' },
          path: '@payloadcms/ui#TagIcon',
        },
        ...config.admin?.components,
      },
    },
    allowHasMany: config.allowHasMany ?? true, // Default true, can override
    parentFieldName,
  }
}
