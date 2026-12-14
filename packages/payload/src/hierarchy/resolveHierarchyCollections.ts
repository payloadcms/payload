import type {
  CollectionConfig,
  CollectionIconProps,
  SanitizedCollectionConfig,
} from '../collections/config/types.js'
import type { Config } from '../config/types.js'
import type {
  JoinField,
  Option,
  RelationshipField,
  SelectField,
  Validate,
} from '../fields/config/types.js'
import type { Document } from '../types/index.js'
import type { SanitizedHierarchyConfig, SanitizedHierarchyRelatedCollection } from './types.js'

import { parsePayloadComponent } from '../cli/commands/generateImportMap/utilities/parsePayloadComponent.js'
import { sanitizeJoinField } from '../fields/config/sanitizeJoinField.js'
import { fieldAffectsData } from '../fields/config/types.js'
import { extractID } from '../utilities/extractID.js'
import { flattenAllFields } from '../utilities/flattenAllFields.js'
import { getHierarchyFieldName, HIERARCHY_CONTENTS_FIELD } from './constants.js'
import { hierarchyCollectionAfterDelete } from './hooks/collectionAfterDelete.js'
import { injectHierarchyButton } from './injectHierarchyButton.js'

/**
 * Resolves hierarchy relationships across collections.
 *
 * This function runs after individual collection sanitization to establish
 * cross-collection hierarchy relationships. It discovers which collections
 * reference each hierarchy and configures the necessary fields, components,
 * and hooks.
 *
 * @remarks
 * Must be called after all collections are sanitized.
 *
 * **What it does:**
 * - Discovers related collections by scanning for hierarchy relationship fields
 * - Injects `HierarchyButton` component when `custom.hierarchy.injectHeaderButton` is set
 * - Adds `collectionSpecific` validation to ensure hierarchy items accept the document type
 * - Injects the `hierarchyType` select field when `collectionSpecific` is enabled
 * - Adds the contents join for hierarchies with related collections
 * - Adds `afterDelete` hook to clear hierarchy references when items are deleted
 * - Populates `relatedCollections` in the sanitized hierarchy config
 */
export const resolveHierarchyCollections = (config: Config): void => {
  const hierarchyCollections =
    config.collections?.filter((col) => col.hierarchy && typeof col.hierarchy === 'object') || []

  for (const hierarchyCollection of hierarchyCollections) {
    const hierarchy = hierarchyCollection.hierarchy

    // TypeScript guard - hierarchy is guaranteed to be an object by the filter above
    if (!hierarchy || typeof hierarchy !== 'object') {
      continue
    }

    const hierarchyConfig = hierarchy as SanitizedHierarchyConfig
    const defaultFieldName = getHierarchyFieldName(hierarchyCollection.slug)
    const parentFieldName = hierarchyConfig.parentFieldName ?? defaultFieldName
    const isParentFieldNameOverridden = parentFieldName !== defaultFieldName
    const collectionSpecific = hierarchyConfig.collectionSpecific
    const typeFieldName = collectionSpecific ? collectionSpecific.fieldName : undefined
    const allowHasMany = hierarchyConfig.allowHasMany ?? true

    // Build relatedCollections by scanning all collections for hierarchy fields
    const sanitizedRelatedCollections: Record<string, SanitizedHierarchyRelatedCollection> = {}

    const selfParentField = hierarchyCollection.fields.find(
      (field) =>
        fieldAffectsData(field) &&
        field.name === parentFieldName &&
        field.type === 'relationship' &&
        field.relationTo === hierarchyCollection.slug,
    ) as RelationshipField | undefined

    // Check if the hierarchy collection's own parent field should be replaced with a header button
    if (selfParentField?.custom?.hierarchy?.injectHeaderButton === true) {
      injectHierarchyButton({
        collection: hierarchyCollection,
        fieldName: parentFieldName,
        hierarchyCollectionSlug: hierarchyCollection.slug,
        parentFieldName: hierarchyConfig.parentFieldName,
      })
    }

    for (const collection of config.collections || []) {
      // Skip the hierarchy collection itself (handled above)
      if (collection.slug === hierarchyCollection.slug) {
        continue
      }

      // Find hierarchy field by the default name (what createFolderField uses)
      const hierarchyField = collection.fields.find(
        (field) =>
          fieldAffectsData(field) &&
          field.name === defaultFieldName &&
          field.type === 'relationship' &&
          field.relationTo === hierarchyCollection.slug,
      ) as RelationshipField | undefined

      // If parentFieldName is overridden, rename the field to match
      if (hierarchyField && isParentFieldNameOverridden) {
        hierarchyField.name = parentFieldName
      }

      if (!hierarchyField) {
        continue
      }

      const fieldHasMany = hierarchyField.hasMany ?? allowHasMany

      // If collectionSpecific, inject validation to check hierarchy allows this collection type
      if (collectionSpecific) {
        injectCollectionSpecificValidation({
          hierarchyField,
          hierarchySlug: hierarchyCollection.slug,
          typeFieldName: typeFieldName!,
        })
      }

      const relatedCollection: SanitizedHierarchyRelatedCollection = {
        fieldName: parentFieldName,
        hasMany: fieldHasMany,
      }
      sanitizedRelatedCollections[collection.slug] = relatedCollection

      // Inject HierarchyButton if field requests it
      if (hierarchyField.custom?.hierarchy?.injectHeaderButton === true) {
        const Field = hierarchyField.admin?.components?.Field
        const component = Field ? parsePayloadComponent(Field) : undefined
        if (component?.path === '@payloadcms/ui' && component.exportName === 'NullField') {
          relatedCollection.usesHeaderPicker = true
        }

        injectHierarchyButton({
          collection,
          fieldName: parentFieldName,
          hierarchyCollectionSlug: hierarchyCollection.slug,
          parentFieldName: hierarchyConfig.parentFieldName,
        })
      }
    }

    // If collectionSpecific, add type field to hierarchy collection
    if (hierarchyConfig.collectionSpecific) {
      injectTypeField({
        config,
        hierarchyCollection,
        parentFieldName: hierarchyConfig.parentFieldName,
        sanitizedRelatedCollections,
        typeFieldName: hierarchyConfig.collectionSpecific.fieldName,
      })
    }

    const relatedSlugs = Object.keys(sanitizedRelatedCollections)

    if (relatedSlugs.length > 0) {
      injectJoinField({
        config,
        hierarchyCollection: hierarchyCollection as SanitizedCollectionConfig,
        parentFieldName,
        relatedSlugs,
      })
    }

    // Update hierarchy config with sanitized relatedCollections
    if (hierarchyConfig) {
      hierarchyConfig.relatedCollections = sanitizedRelatedCollections
    }

    // Add afterDelete hook to clear folder references from related documents
    if (relatedSlugs.length > 0) {
      injectAfterDeleteHook({
        hierarchyCollection,
        sanitizedRelatedCollections,
      })
    }

    // Add sidebar tab for this hierarchy collection (unless explicitly disabled)
    if (hierarchyConfig.admin.injectSidebarTab !== false) {
      injectSidebarTab({
        config,
        hierarchyCollection,
      })

      // Hide from nav when sidebar tab is injected (unless user explicitly set group)
      if (hierarchyCollection.admin?.group === undefined) {
        hierarchyCollection.admin = {
          ...hierarchyCollection.admin,
          group: false,
        }
      }
    }
  }
}

/**
 * Injects validation for collectionSpecific hierarchy fields.
 * Ensures the selected hierarchy item allows documents of this collection type.
 */
function injectCollectionSpecificValidation({
  hierarchyField,
  hierarchySlug,
  typeFieldName,
}: {
  hierarchyField: RelationshipField
  hierarchySlug: string
  typeFieldName: string
}): void {
  const existingValidate = hierarchyField.validate

  const validate: Validate<unknown> = async (value, options) => {
    // Run existing validation first if present
    if (existingValidate) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const existingResult = await existingValidate(value as any, options as any)
      if (existingResult !== true) {
        return existingResult
      }
    }

    return validateCollectionSpecificHierarchy({
      hierarchySlug,
      options,
      typeFieldName,
      value,
    })
  }

  hierarchyField.validate = validate
}

type HierarchyValidationOptions = Parameters<Validate<unknown>>[1]

const validateCollectionSpecificHierarchy = async ({
  hierarchySlug,
  options,
  typeFieldName,
  value,
}: {
  hierarchySlug: string
  options: HierarchyValidationOptions
  typeFieldName: string
  value: unknown
}): Promise<string | true> => {
  if (!value || (Array.isArray(value) && value.length === 0)) {
    return true
  }

  const { collectionSlug, overrideAccess, previousValue, req } = options
  const newIDs = (Array.isArray(value) ? value : [value]).map((item) => extractID<Document>(item))

  const previousIDs = new Set(
    (Array.isArray(previousValue) ? previousValue : previousValue ? [previousValue] : []).map(
      (item) => extractID<Document>(item),
    ),
  )

  for (const newID of newIDs) {
    if (previousIDs.has(newID)) {
      continue
    }

    let parentItem: Document | null = null
    if (typeof newID === 'string' || typeof newID === 'number') {
      try {
        parentItem = await req.payload.findByID({
          id: newID,
          collection: hierarchySlug,
          depth: 0,
          overrideAccess: overrideAccess ?? false,
          req,
          select: { [typeFieldName]: true },
        })
      } catch {
        return `Hierarchy item with ID ${newID} not found`
      }
    }

    if (!parentItem) {
      return `Hierarchy item with ID ${newID} not found`
    }

    const allowedTypes: string[] = (parentItem[typeFieldName] as string[]) || []

    if (allowedTypes.length === 0 || (collectionSlug && allowedTypes.includes(collectionSlug))) {
      continue
    }

    return `Hierarchy item "${newID}" does not allow documents of type "${collectionSlug}"`
  }

  return true
}

/**
 * Injects the hierarchyType select field into a hierarchy collection.
 */
function injectTypeField({
  config,
  hierarchyCollection,
  parentFieldName,
  sanitizedRelatedCollections,
  typeFieldName,
}: {
  config: Config
  hierarchyCollection: CollectionConfig | SanitizedCollectionConfig
  parentFieldName: string
  sanitizedRelatedCollections: Record<string, SanitizedHierarchyRelatedCollection>
  typeFieldName: string
}): void {
  const collectionOptions: Option[] = Object.keys(sanitizedRelatedCollections).map((slug) => {
    const relatedCollection = config.collections?.find((c) => c.slug === slug)

    return {
      label: relatedCollection?.labels?.plural || slug,
      value: slug,
    }
  })

  const typeField: SelectField = {
    name: typeFieldName,
    type: 'select',
    admin: {
      components: {
        Field: {
          path: '@payloadcms/ui/rsc#HierarchyTypeFieldServer',
          serverProps: {
            collectionOptions,
            parentFieldName,
          },
        },
      },
      position: 'sidebar',
    },
    hasMany: true,
    label: ({ t }) => t('general:allowedTypes'),
    options: collectionOptions,
  }

  hierarchyCollection.fields = hierarchyCollection.fields || []

  // This can run again on the same `fields` array, so replace the field if it already exists
  const existingTypeFieldIndex = hierarchyCollection.fields.findIndex(
    (field) => fieldAffectsData(field) && field.name === typeFieldName,
  )

  if (existingTypeFieldIndex === -1) {
    hierarchyCollection.fields.push(typeField)
  } else {
    hierarchyCollection.fields[existingTypeFieldIndex] = typeField
  }

  // Recompute flattenedFields since we added a field after initial sanitization
  // This is required for the field to be queryable
  if ('flattenedFields' in hierarchyCollection) {
    hierarchyCollection.flattenedFields = flattenAllFields({
      fields: hierarchyCollection.fields,
    })
  }
}

/**
 * Injects a join field to query all children of a hierarchy item.
 */
function injectJoinField({
  config,
  hierarchyCollection,
  parentFieldName,
  relatedSlugs,
}: {
  config: Config
  hierarchyCollection: SanitizedCollectionConfig
  parentFieldName: string
  relatedSlugs: string[]
}): void {
  if (
    hierarchyCollection.fields.some(
      (field) => fieldAffectsData(field) && field.name === HIERARCHY_CONTENTS_FIELD,
    )
  ) {
    return
  }

  const collection = [hierarchyCollection.slug, ...relatedSlugs]
  const titleFields = new Set(
    config.collections
      ?.filter(({ slug }) => collection.includes(slug))
      .map(({ admin }) => admin?.useAsTitle || 'id'),
  )
  const joinField: JoinField = {
    name: HIERARCHY_CONTENTS_FIELD,
    type: 'join',
    admin: { defaultColumns: [...titleFields] },
    collection,
    hasMany: true,
    label: ({ t }) => t('general:documents'),
    on: parentFieldName,
  }

  hierarchyCollection.fields.push(joinField)

  // Sanitize the join field to register it properly
  sanitizeJoinField({
    config,
    field: joinField,
    joins: hierarchyCollection.joins,
    parentIsLocalized: false,
    polymorphicJoins: hierarchyCollection.polymorphicJoins,
  })

  // Recompute flattenedFields since we added a field after initial sanitization
  hierarchyCollection.flattenedFields = flattenAllFields({
    fields: hierarchyCollection.fields,
  })
}

/**
 * Injects afterDelete hook to clear hierarchy references from related documents.
 */
function injectAfterDeleteHook({
  hierarchyCollection,
  sanitizedRelatedCollections,
}: {
  hierarchyCollection: CollectionConfig | SanitizedCollectionConfig
  sanitizedRelatedCollections: Record<string, SanitizedHierarchyRelatedCollection>
}): void {
  // Build map of collection slugs to their field names
  const relatedCollectionFieldMap: Record<string, string> = {}
  for (const [slug, relatedConfig] of Object.entries(sanitizedRelatedCollections)) {
    relatedCollectionFieldMap[slug] = relatedConfig.fieldName
  }

  hierarchyCollection.hooks = hierarchyCollection.hooks || {}
  hierarchyCollection.hooks.afterDelete = [
    ...(hierarchyCollection.hooks.afterDelete || []),
    hierarchyCollectionAfterDelete({ relatedCollections: relatedCollectionFieldMap }),
  ]
}

/**
 * Injects a sidebar tab for a hierarchy collection.
 */
function injectSidebarTab({
  config,
  hierarchyCollection,
}: {
  config: Config
  hierarchyCollection: CollectionConfig
}): void {
  const tabSlug = `hierarchy-${hierarchyCollection.slug}`
  const collectionIcon = hierarchyCollection.admin?.components?.Icon
  const iconComponent =
    typeof collectionIcon === 'string' ? { path: collectionIcon } : collectionIcon

  // Initialize admin config structure
  config.admin = config.admin || {}
  config.admin.components = config.admin.components || {}
  config.admin.components.sidebar = config.admin.components.sidebar || {}
  config.admin.components.sidebar.tabs = config.admin.components.sidebar.tabs || []

  // Check if tab already exists
  const hasTab = config.admin.components.sidebar.tabs.some((tab) => tab.slug === tabSlug)

  if (!hasTab) {
    config.admin.components.sidebar.tabs.push({
      slug: tabSlug,
      components: {
        Content: {
          clientProps: {
            hierarchyCollectionSlug: hierarchyCollection.slug,
          },
          path: '@payloadcms/ui/rsc#HierarchySidebarTabServer',
        },
        Icon: iconComponent
          ? {
              ...iconComponent,
              clientProps: {
                sizeVariant: 'default',
                ...iconComponent.clientProps,
                placement: 'sidebar-tab',
              } satisfies CollectionIconProps,
            }
          : false,
      },
      label: hierarchyCollection.labels?.plural || hierarchyCollection.slug,
    })
  }
}
