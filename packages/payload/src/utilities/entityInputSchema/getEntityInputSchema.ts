import type {
  CollectionSlug,
  FlattenedField,
  GlobalSlug,
  PayloadRequest,
  SanitizedCollectionConfig,
  SanitizedCollectionPermission,
  SanitizedGlobalConfig,
  SanitizedGlobalPermission,
} from '../../index.js'
import type { SchemaPurpose } from '../configToJSONSchema.js'
import type { EntityInputSchema } from './types.js'

import { entityToStandaloneJSONSchema } from '../configToJSONSchema.js'
import { filterFieldsByAccess } from './filterFieldsByAccess.js'
import { sanitizeEntitySchema } from './sanitizeEntitySchema.js'

export const getCollectionInputSchema = ({
  collectionSlug,
  permissions,
  req,
  shouldKeepDeprecatedProperties,
  schemaPurpose = shouldKeepDeprecatedProperties ? 'validation' : 'discovery',
}: {
  collectionSlug: CollectionSlug
  permissions?: SanitizedCollectionPermission
  req: PayloadRequest
  /** Defaults to discovery for CLI and MCP clients. */
  schemaPurpose?: SchemaPurpose
  /** @deprecated Use `schemaPurpose: 'validation'` to accept deprecated properties. */
  shouldKeepDeprecatedProperties?: boolean
}): EntityInputSchema | null => {
  const collection = req.payload.collections[collectionSlug]?.config

  if (!collection) {
    return null
  }

  if (!permissions) {
    return buildEntityInputSchema({ entity: collection, req, schemaPurpose })
  }

  const fieldsAllowedByAccess = filterFieldsByAccess({
    blocks: req.payload.config.blocks,
    fields: collection.flattenedFields,
    permissions,
    shouldExcludeField: ({ create, update }) => !create && !update,
  })

  return buildEntityInputSchema({
    entity: collection,
    fields: fieldsAllowedByAccess,
    req,
    schemaPurpose,
  })
}

export const getGlobalInputSchema = ({
  globalSlug,
  permissions,
  req,
  shouldKeepDeprecatedProperties,
  schemaPurpose = shouldKeepDeprecatedProperties ? 'validation' : 'discovery',
}: {
  globalSlug: GlobalSlug
  permissions?: SanitizedGlobalPermission
  req: PayloadRequest
  /** Defaults to discovery for CLI and MCP clients. */
  schemaPurpose?: SchemaPurpose
  /** @deprecated Use `schemaPurpose: 'validation'` to accept deprecated properties. */
  shouldKeepDeprecatedProperties?: boolean
}): EntityInputSchema | null => {
  const global = req.payload.config.globals.find((globalConfig) => globalConfig.slug === globalSlug)

  if (!global) {
    return null
  }

  if (!permissions) {
    return buildEntityInputSchema({ entity: global, req, schemaPurpose })
  }

  const fieldsAllowedByAccess = filterFieldsByAccess({
    blocks: req.payload.config.blocks,
    fields: global.flattenedFields,
    permissions,
    shouldExcludeField: ({ create, update }) => !create && !update,
  })

  return buildEntityInputSchema({
    entity: global,
    fields: fieldsAllowedByAccess,
    req,
    schemaPurpose,
  })
}

const buildEntityInputSchema = ({
  entity,
  fields = entity.flattenedFields,
  req,
  schemaPurpose,
}: {
  entity: SanitizedCollectionConfig | SanitizedGlobalConfig
  fields?: FlattenedField[]
  req: PayloadRequest
  schemaPurpose: SchemaPurpose
}): EntityInputSchema => {
  // The core schema generator reads flattenedFields from the entity and has no fields argument.
  const entityForSchema = { ...entity, flattenedFields: fields }
  const schema = entityToStandaloneJSONSchema({
    config: req.payload.config,
    defaultIDType: req.payload.db.defaultIDType,
    entity: entityForSchema,
    i18n: req.i18n,
    schemaPurpose,
    variant: 'input',
  }) as unknown as EntityInputSchema

  return sanitizeEntitySchema({ schema, schemaPurpose })
}
