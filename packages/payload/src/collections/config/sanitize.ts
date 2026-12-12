import type { Config } from '../../config/types.js'
import type { RichTextSanitizer } from '../../fields/config/sanitize.js'
import type { OrderableJoinInfo } from '../../fields/config/sanitizeJoinField.js'
import type { SanitizedDrafts } from '../../versions/types.js'
import type {
  CollectionConfig,
  SanitizedCollectionConfig,
  SanitizedJoin,
  SanitizedJoins,
} from './types.js'

import { omitAPIKey } from '../../auth/baseFields/apiKey.js'
import { apiKeyRevealEndpoint, authCollectionEndpoints } from '../../auth/endpoints/index.js'
import { getBaseAuthFields } from '../../auth/getAuthFields.js'
import { withBaseAccess, withBaseAdminAccess } from '../../auth/withBaseAccess.js'
import { TimestampsRequired } from '../../errors/TimestampsRequired.js'
import {
  createCreatedByField,
  createUpdatedByField,
  sanitizeAuthorship,
} from '../../fields/baseFields/authorship/index.js'
import { sanitizeFields } from '../../fields/config/sanitize.js'
import { fieldAffectsData } from '../../fields/config/types.js'
import { mergeBaseFields } from '../../fields/mergeBaseFields.js'
import { buildFoldersHierarchy, buildTagsHierarchy } from '../../hierarchy/presets.js'
import { sanitizeHierarchyCollection } from '../../hierarchy/sanitizeHierarchyCollection.js'
import { uploadCollectionEndpoints } from '../../uploads/endpoints/index.js'
import { withLegacyCloudUploadFileData } from '../../uploads/fileVersioning/storedFiles.js'
import { getBaseUploadFields } from '../../uploads/getBaseFields.js'
import { validateFileSpecificFields } from '../../uploads/validateFileSpecificFields.js'
import { flattenAllFields } from '../../utilities/flattenAllFields.js'
import { formatLabels } from '../../utilities/formatLabels.js'
import { traverseForLocalizedFields } from '../../utilities/traverseForLocalizedFields.js'
import { baseVersionFields } from '../../versions/baseFields.js'
import { versionDefaults } from '../../versions/defaults.js'
import {
  isInheritedReadVersionsAccess,
  markInheritedReadVersionsAccess,
} from '../../versions/isInheritedReadVersionsAccess.js'
import {
  defaultCollectionEndpoints,
  duplicateEndpoint,
  restoreFileVersionEndpoint,
} from '../endpoints/index.js'
import {
  addDefaultsToAuthConfig,
  addDefaultsToCollectionConfig,
  createInheritedReadVersionsAccess,
} from './defaults.js'
import { sanitizeCompoundIndexes } from './sanitizeCompoundIndexes.js'
import { validateUseAsThumbnail } from './useAsThumbnail.js'
import { validateUseAsTitle } from './useAsTitle.js'

/**
 * Warns at startup when custom collection views are misconfigured with a missing `path`.
 * Views without `path` will never be matched by the router and are silently ignored.
 */
export const warnOnInvalidCustomViews = (collection: CollectionConfig): void => {
  const views = collection.admin?.components?.views
  if (!views || typeof views !== 'object') {
    return
  }

  for (const [key, view] of Object.entries(views)) {
    if (key === 'edit' || key === 'list') {
      continue
    }

    if (view && typeof view === 'object' && 'Component' in view && !('path' in view)) {
      console.warn(
        `[Payload] Custom collection view "${key}" in collection "${collection.slug}" is missing a "path" property. The view will never be rendered.`,
      )
    }

    if (view && typeof view === 'object' && 'path' in view && !('Component' in view)) {
      console.warn(
        `[Payload] Custom collection view "${key}" in collection "${collection.slug}" has a "path" but is missing a "Component". The view will never be rendered.`,
      )
    }
  }
}

export const sanitizeCollection = (
  config: Config,
  collection: CollectionConfig,
  richTextSanitizers?: RichTextSanitizer[],
  _validRelationships?: string[],
  /**
   * Tracker for orderable join fields - populated during sanitization
   */
  orderableJoins?: OrderableJoinInfo[],
): SanitizedCollectionConfig => {
  if (collection._sanitized) {
    return collection as SanitizedCollectionConfig
  }

  collection._sanitized = true

  warnOnInvalidCustomViews(collection)

  // /////////////////////////////////
  // Make copy of collection config
  // /////////////////////////////////

  const sanitized: CollectionConfig = addDefaultsToCollectionConfig(collection)

  // /////////////////////////////////
  // Convert folders/tags to hierarchy
  // /////////////////////////////////

  const hierarchyOptionCount = [sanitized.folders, sanitized.tags, sanitized.hierarchy].filter(
    Boolean,
  ).length
  if (hierarchyOptionCount > 1) {
    throw new Error(
      `Collection "${sanitized.slug}": Only one of 'folders', 'tags', or 'hierarchy' can be specified`,
    )
  }

  if (hierarchyOptionCount > 0 && !sanitized.admin?.components?.Icon) {
    let defaultIcon = '@payloadcms/ui#DiagramIcon'
    if (sanitized.folders) {
      defaultIcon = '@payloadcms/ui#FolderIcon'
    } else if (sanitized.tags) {
      defaultIcon = '@payloadcms/ui#TagIcon'
    }

    sanitized.admin = {
      ...sanitized.admin,
      components: { ...sanitized.admin?.components, Icon: defaultIcon },
    }
  }

  if (sanitized.folders) {
    sanitized.labels = {
      plural: 'Folders',
      singular: 'Folder',
      ...sanitized.labels,
    }
    sanitized.hierarchy = buildFoldersHierarchy(sanitized.folders, sanitized.slug)
    // Set admin.group: false when sidebar tab enabled (folders accessed via tab)
    const sidebarTabEnabled =
      typeof sanitized.hierarchy === 'object' &&
      sanitized.hierarchy.admin?.injectSidebarTab !== false
    if (sidebarTabEnabled && sanitized.admin!.group === undefined) {
      sanitized.admin!.group = false
    }
    delete sanitized.folders
  }

  if (sanitized.tags) {
    sanitized.labels = {
      plural: 'Tags',
      singular: 'Tag',
      ...sanitized.labels,
    }
    sanitized.hierarchy = buildTagsHierarchy(sanitized.tags, sanitized.slug)
    // Tags also hidden from nav by default
    if (sanitized.admin!.group === undefined) {
      sanitized.admin!.group = false
    }
    delete sanitized.tags
  }

  // /////////////////////////////////
  // Sanitize fields
  // /////////////////////////////////

  const validRelationships = _validRelationships ?? config.collections!.map((c) => c.slug) ?? []

  const joins: SanitizedJoins = {}

  const polymorphicJoins: SanitizedJoin[] = []

  // Inject createdBy / updatedBy (unless already defined) before sanitizing fields.
  const authorship = sanitizeAuthorship(sanitized.authorship)
  sanitized.authorship = authorship

  if (authorship.createdBy || authorship.updatedBy) {
    const authCollections = config
      .collections!.filter((collectionConfig) => collectionConfig.auth)
      .map((collectionConfig) => collectionConfig.slug)

    let hasCreatedBy = false
    let hasUpdatedBy = false

    sanitized.fields.some((field) => {
      if (fieldAffectsData(field)) {
        if (field.name === 'createdBy') {
          hasCreatedBy = true
        }

        if (field.name === 'updatedBy') {
          hasUpdatedBy = true
        }

        // A user may spread `getAuthorshipFields` into their `fields` to customize these
        // without knowing the auth collections; backfill the polymorphic relationTo here.
        if (
          (field.name === 'createdBy' || field.name === 'updatedBy') &&
          field.type === 'relationship' &&
          (!field.relationTo || (Array.isArray(field.relationTo) && field.relationTo.length === 0))
        ) {
          field.relationTo = authCollections
        }
      }

      return hasCreatedBy && hasUpdatedBy
    })

    if (authCollections.length > 0) {
      if (authorship.createdBy && !hasCreatedBy) {
        sanitized.fields.push(createCreatedByField({ authCollections }))
      }

      if (authorship.updatedBy && !hasUpdatedBy) {
        sanitized.fields.push(createUpdatedByField({ authCollections }))
      }
    }
  }

  sanitized.fields = sanitizeFields({
    collectionConfig: sanitized,
    config,
    fields: sanitized.fields,
    joinPath: '',
    joins,
    orderableJoins,
    parentIsLocalized: false,
    polymorphicJoins,
    richTextSanitizers,
    validRelationships,
  })

  if (sanitized.auth) {
    // disable duplicate for auth enabled collections by default
    sanitized.disableDuplicate = sanitized.disableDuplicate ?? true
  }

  if (sanitized.endpoints !== false) {
    if (!sanitized.endpoints) {
      sanitized.endpoints = []
    }

    if (sanitized.auth) {
      for (const endpoint of authCollectionEndpoints) {
        sanitized.endpoints.push(endpoint)
      }

      if (
        typeof sanitized.auth === 'object' &&
        typeof sanitized.auth.useAPIKey === 'object' &&
        sanitized.auth.useAPIKey.reveal === true
      ) {
        sanitized.endpoints.push(apiKeyRevealEndpoint)
      }
    }

    if (sanitized.upload) {
      if (
        typeof sanitized.upload === 'object' &&
        sanitized.upload.localized &&
        sanitized.versions
      ) {
        sanitized.endpoints.push(restoreFileVersionEndpoint)
      }
      for (const endpoint of uploadCollectionEndpoints) {
        sanitized.endpoints.push(endpoint)
      }
    }

    for (const endpoint of defaultCollectionEndpoints) {
      if (endpoint !== duplicateEndpoint || sanitized.disableDuplicate !== true) {
        sanitized.endpoints.push(endpoint)
      }
    }
  }

  if (sanitized.timestamps !== false) {
    // add default timestamps fields only as needed
    let hasUpdatedAt: boolean | null = null
    let hasCreatedAt: boolean | null = null
    let hasDeletedAt: boolean | null = null

    sanitized.fields.some((field) => {
      if (fieldAffectsData(field)) {
        if (field.name === 'updatedAt') {
          hasUpdatedAt = true
        }

        if (field.name === 'createdAt') {
          hasCreatedAt = true
        }

        if (field.name === 'deletedAt') {
          hasDeletedAt = true
        }
      }

      return hasCreatedAt && hasUpdatedAt && (!sanitized.trash || hasDeletedAt)
    })

    if (!hasUpdatedAt) {
      sanitized.fields.push({
        name: 'updatedAt',
        type: 'date',
        admin: {
          disabled: { bulkEdit: true },
          hidden: true,
        },
        index: true,
        label: ({ t }) => t('general:updatedAt'),
      })
    }

    if (!hasCreatedAt) {
      sanitized.fields.push({
        name: 'createdAt',
        admin: {
          disabled: { bulkEdit: true },
          hidden: true,
        },
        // The default sort for list view is createdAt. Thus, enabling indexing by default, is a major performance improvement, especially for large or a large amount of collections.
        type: 'date',
        index: true,
        label: ({ t }) => t('general:createdAt'),
      })
    }

    if (sanitized.trash && !hasDeletedAt) {
      sanitized.fields.push({
        name: 'deletedAt',
        type: 'date',
        admin: {
          disabled: { bulkEdit: true },
          hidden: true,
        },
        index: true,
        label: ({ t }) => t('general:deletedAt'),
      })
    }
  }

  const defaultLabels = formatLabels(sanitized.slug)

  sanitized.labels = {
    plural: sanitized.labels?.plural || defaultLabels.plural,
    singular: sanitized.labels?.singular || defaultLabels.singular,
  }

  if (sanitized.versions) {
    if (sanitized.timestamps === false) {
      throw new TimestampsRequired(collection)
    }

    if (sanitized.versions === true) {
      sanitized.versions = {
        drafts: false,
        maxPerDoc: 100,
      }
    }

    sanitized.versions.maxPerDoc =
      typeof sanitized.versions.maxPerDoc === 'number' ? sanitized.versions.maxPerDoc : 100

    if (sanitized.versions.drafts) {
      if (sanitized.versions.drafts === true) {
        sanitized.versions.drafts = {
          autosave: false,
          validate: false,
        }
      }

      const hasLocalizedFields =
        (typeof sanitized.upload === 'object' && sanitized.upload.localized) ||
        traverseForLocalizedFields(sanitized.fields)

      // Auto-enable per-locale status when localization is configured and the collection has localized fields.
      ;(sanitized.versions.drafts as SanitizedDrafts).localizeStatus = !!(
        config.localization && hasLocalizedFields
      )

      if (sanitized.versions.drafts.autosave === true) {
        sanitized.versions.drafts.autosave = {
          interval: versionDefaults.autosaveInterval,
        }
      }

      if (sanitized.versions.drafts.validate === undefined) {
        sanitized.versions.drafts.validate = false
      }

      sanitized.fields = mergeBaseFields(
        sanitized.fields,
        baseVersionFields({
          localized: (sanitized.versions.drafts as SanitizedDrafts).localizeStatus ?? false,
        }),
      )
    }
  } else {
    delete sanitized.versions
  }

  // Sanitize hierarchy configuration (phase 1 - per collection)
  sanitizeHierarchyCollection(sanitized, config)

  if (sanitized.upload) {
    if (sanitized.upload === true) {
      sanitized.upload = {}
    }

    sanitized.upload.cacheTags = sanitized.upload?.cacheTags ?? true
    sanitized.upload.bulkUpload = sanitized.upload?.bulkUpload ?? true
    sanitized.upload.staticDir = sanitized.upload.staticDir || sanitized.slug
    sanitized.admin!.useAsTitle =
      sanitized.admin?.useAsTitle && sanitized.admin.useAsTitle !== 'id'
        ? sanitized.admin.useAsTitle
        : 'filename'

    const uploadFields = getBaseUploadFields({
      collection: sanitized,
      config,
    })
    if (sanitized.upload.localized) {
      if (!config.localization) {
        throw new Error(
          `Collection "${sanitized.slug}": upload.localized requires project localization.`,
        )
      }
      if (
        sanitized.upload.uploadInstructions &&
        !sanitized.upload.uploadInstructions.requiresUploadReceipt
      ) {
        throw new Error(
          `Collection "${sanitized.slug}": custom client uploads with upload.localized require uploadInstructions.requiresUploadReceipt: true and a signed upload receipt.`,
        )
      }
      validateFileSpecificFields({
        fields: sanitized.fields,
        names: sanitized.upload.fileSpecificFields,
      })
      const fileFields = new Set([
        ...uploadFields.flatMap((field) => (fieldAffectsData(field) ? [field.name] : [])),
        '_objectKey',
        ...(sanitized.upload.fileSpecificFields ?? []),
      ])
      for (const field of [...sanitized.fields, ...uploadFields]) {
        if (
          fieldAffectsData(field) &&
          fileFields.has(field.name) &&
          'localized' in field &&
          field.localized === false
        ) {
          throw new Error(
            `Collection "${sanitized.slug}": file field "${field.name}" must be localized.`,
          )
        }
      }
      sanitized.fields = sanitized.fields.map((field) =>
        fieldAffectsData(field) && fileFields.has(field.name)
          ? { ...field, localized: true }
          : field,
      )
    }

    sanitized.fields = mergeBaseFields(sanitized.fields, uploadFields)
    sanitized.hooks = {
      ...sanitized.hooks,
      beforeRead: [
        ({ doc, req }) => withLegacyCloudUploadFileData({ collection: sanitized, doc, req }),
        ...(sanitized.hooks?.beforeRead || []),
      ],
    }
  }

  if (sanitized.auth) {
    sanitized.auth = addDefaultsToAuthConfig(
      typeof sanitized.auth === 'boolean' ? {} : sanitized.auth,
    )

    if (sanitized.auth.refreshTokens && !sanitized.auth.useSessions) {
      throw new Error(
        `Collection "${sanitized.slug}": auth.refreshTokens requires auth.useSessions`,
      )
    }

    if (!collection?.admin?.useAsTitle) {
      sanitized.admin!.useAsTitle = sanitized.auth.loginWithUsername ? 'username' : 'email'
    }

    if (sanitized.auth.useAPIKey) {
      sanitized.hooks!.beforeRead!.unshift(omitAPIKey)
    }

    sanitized.fields = mergeBaseFields(
      sanitized.fields,
      getBaseAuthFields(sanitized.auth, sanitized.fields),
    )
  }

  if (collection?.admin?.pagination?.limits?.length) {
    sanitized.admin!.pagination!.limits = collection.admin.pagination.limits
  }

  for (const operation of ['create', 'delete', 'read', 'unlock', 'update', 'validate'] as const) {
    sanitized.access![operation] = withBaseAccess({
      slug: sanitized.slug,
      access: sanitized.access?.[operation],
      entityType: 'collection',
      operation,
    })
  }

  sanitized.access!.admin = withBaseAdminAccess({
    slug: sanitized.slug,
    access: sanitized.access?.admin,
  })

  if (sanitized.versions) {
    const inheritsReadAccess = isInheritedReadVersionsAccess(sanitized.access!.readVersions)
    const readVersions = inheritsReadAccess
      ? createInheritedReadVersionsAccess(sanitized.access!.read!)
      : sanitized.access!.readVersions
    const readVersionsWithBaseAccess = withBaseAccess({
      slug: sanitized.slug,
      access: readVersions,
      entityType: 'collection',
      operation: 'readVersions',
    })

    sanitized.access!.readVersions = inheritsReadAccess
      ? markInheritedReadVersionsAccess(readVersionsWithBaseAccess)
      : readVersionsWithBaseAccess
  }

  const sanitizedConfig = sanitized as SanitizedCollectionConfig

  sanitizedConfig.joins = joins
  sanitizedConfig.polymorphicJoins = polymorphicJoins

  sanitizedConfig.flattenedFields = flattenAllFields({ fields: sanitizedConfig.fields })

  validateUseAsTitle(sanitized)
  validateUseAsThumbnail({ config: sanitizedConfig })

  if (!sanitizedConfig.admin.useAsThumbnail) {
    const uploadField = sanitizedConfig.flattenedFields.find(
      (field) => fieldAffectsData(field) && field.type === 'upload',
    )

    if (uploadField && fieldAffectsData(uploadField)) {
      sanitizedConfig.admin.useAsThumbnail = uploadField.name
    }
  }

  sanitizedConfig.sanitizedIndexes = sanitizeCompoundIndexes({
    fields: sanitizedConfig.flattenedFields,
    indexes: sanitizedConfig.indexes,
  })

  return sanitizedConfig
}
