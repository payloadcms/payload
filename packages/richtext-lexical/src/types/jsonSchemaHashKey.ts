import type { JSONSchema4 } from 'json-schema'

import type { JSONSchemaArgs, JSONSchemaFn } from '../features/typesServer.js'

export type JSONSchemaHashKeyFn = (
  args: {
    /** The schema this node's `jsonSchema` returned for the same arguments. */
    schema: JSONSchema4
  } & JSONSchemaArgs,
) => unknown

const hashKeys = new WeakMap<JSONSchemaFn, JSONSchemaHashKeyFn>()

/**
 * Names the node union after what `hashKey` returns instead of the schema `jsonSchema` returns.
 * Lets nodes whose schema lists the config's collections keep the union name when collections are
 * added. Within one config, equal keys must produce equal schemas.
 */
export const withJSONSchemaHashKey = (
  jsonSchema: JSONSchemaFn,
  hashKey: JSONSchemaHashKeyFn,
): JSONSchemaFn => {
  hashKeys.set(jsonSchema, hashKey)
  return jsonSchema
}

export const getJSONSchemaHashKey = (jsonSchema: JSONSchemaFn): JSONSchemaHashKeyFn | undefined =>
  hashKeys.get(jsonSchema)
