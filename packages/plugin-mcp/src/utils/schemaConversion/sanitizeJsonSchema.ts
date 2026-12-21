import type { JSONSchema4 } from 'json-schema'

/**
 * Removes internal Payload properties (id, createdAt, updatedAt) from the root
 * of a JSON Schema so they don't appear in the generated Zod validation schema.
 * Nested array rows keep `id`, made optional by stripping it from `required`,
 * so clients can update existing rows in place.
 *
 * Additionally normalizes nullable type arrays (e.g. `['array', 'null']` →
 * `'array'`) throughout the schema tree. Without this, `json-schema-to-zod`
 * emits a Zod union which the MCP SDK serialises back as `anyOf`, stripping
 * the concrete `type` from the output and breaking schema introspection.
 *
 * Also lets nullable enums (optional select and radio fields) accept `null`.
 */
export function sanitizeJsonSchema(schema: JSONSchema4, isRoot = true): JSONSchema4 {
  if (isRoot) {
    delete schema?.properties?.id
    delete schema?.properties?.createdAt
    delete schema?.properties?.updatedAt
    allowNullInNullableEnums(schema)
  }

  if (Array.isArray(schema.required)) {
    schema.required = schema.required.filter((field) => field !== 'id')
    if (schema.required.length === 0) {
      delete schema.required
    }
  }

  if (schema.properties && typeof schema.properties === 'object') {
    for (const key of Object.keys(schema.properties)) {
      const prop = schema.properties[key] as JSONSchema4
      if (!prop || typeof prop !== 'object') {
        continue
      }
      normalizeNullableType(prop)
      if (prop.properties) {
        sanitizeJsonSchema(prop, false)
      }
      if (prop.items && typeof prop.items === 'object' && !Array.isArray(prop.items)) {
        sanitizeJsonSchema(prop.items, false)
      }
    }
  }

  return schema
}

// Keywords whose values are schemas, or maps or lists of schemas. Values under any other keyword,
// such as `default`, `const`, `enum` or `examples`, are data and are left as they are.
const schemaMapKeywords = ['properties', 'patternProperties', 'definitions', '$defs']
const subschemaKeywords = [
  'items',
  'additionalItems',
  'additionalProperties',
  'not',
  'anyOf',
  'allOf',
  'oneOf',
]

/**
 * Adds `null` to the `enum` of every schema whose `type` allows `null`.
 *
 * An optional select or radio field is described as `type: ['string', 'null']`
 * with an `enum` of its option values only. `json-schema-to-zod` builds the Zod
 * schema from the `enum` alone, so `null` is rejected, although reads return
 * `null` for an empty field and the update operation accepts it. A document
 * read through the find tool could then not be sent back to the update tool.
 *
 * Walks every subschema, including block rows under `anyOf` / `oneOf`.
 */
function allowNullInNullableEnums(schema: unknown): void {
  if (!schema || typeof schema !== 'object' || Array.isArray(schema)) {
    return
  }
  const node = schema as JSONSchema4 & Record<string, unknown>
  if (
    Array.isArray(node.type) &&
    node.type.includes('null') &&
    Array.isArray(node.enum) &&
    !node.enum.includes(null)
  ) {
    node.enum = [...node.enum, null]
  }
  for (const keyword of schemaMapKeywords) {
    const map = node[keyword]
    if (map && typeof map === 'object') {
      Object.values(map).forEach(allowNullInNullableEnums)
    }
  }
  for (const keyword of subschemaKeywords) {
    ;[node[keyword]].flat().forEach(allowNullInNullableEnums)
  }
}

/**
 * Strips `'null'` from a `type` array only when the remaining type is a
 * complex structural type (`array` or `object`).
 *
 * Simple scalar types (`string`, `number`, `boolean`) are intentionally
 * preserved as `['string', 'null']` so that the MCP SDK serialises them as a
 * compact inline `type` array. Complex types however cause `zodToJsonSchema`
 * to emit `anyOf: [{ type: 'array', items: ... }, { type: 'null' }]`, which
 * has no top-level `type` property and breaks schema introspection by clients.
 */
function normalizeNullableType(schema: JSONSchema4): void {
  if (!Array.isArray(schema.type)) {
    return
  }
  const nonNullTypes = schema.type.filter((t) => t !== 'null')
  if (nonNullTypes.length === 1 && (nonNullTypes[0] === 'array' || nonNullTypes[0] === 'object')) {
    schema.type = nonNullTypes[0]
  }
}
