import type { JSONSchema4 } from 'json-schema'

import { createHash } from 'crypto'
import { InvalidConfiguration, isSameShape, registerExplicitInterface } from 'payload'

import type { JSONSchemaArgs } from '../features/typesServer.js'
import type { SanitizedServerEditorConfig } from '../lexical/config/types.js'
import type { LexicalRichTextAdapter } from './index.js'

import {
  CORE_LEXICAL_TYPE_STRING,
  lineBreakNodeJSONSchema,
  paragraphNodeJSONSchema,
  rootNodeJSONSchema,
  tabNodeJSONSchema,
  textNodeJSONSchema,
} from './builtInNodes.js'
import { getJSONSchemaHashKey } from './jsonSchemaHashKey.js'
import { elementNodeSchema } from './jsonSchemaHelpers.js'

/**
 * The node-union name is the editor's `interfaceName`, or else a hash of its own schema (so
 * identical editors dedupe), using the
 * hash key of nodes registered with `withJSONSchemaHashKey` instead of their schema.
 * Since the schema references the union name, we use a placeholder during build
 * and substitute the real hash once everything's assembled. Features can derive
 * sibling names (e.g. `LexicalLinkFields_<hash>`) using the bare hash placeholder.
 */
const NODE_UNION_HASH_PLACEHOLDER = '__LEXICAL_NODE_UNION_HASH__'
const NODE_UNION_NAME_PLACEHOLDER = `LexicalNodes_${NODE_UNION_HASH_PLACEHOLDER}`

/**
 * Node unions registered under an `interfaceName`, per definitions map. An editor that generates
 * the same types under another name becomes a `$ref` to the first one, so the content is emitted
 * once (in TypeScript, `type PageNodes = PostNodes`).
 */
const namedNodeUnions = new WeakMap<
  Map<string, JSONSchema4>,
  { interfaceName: string; name: string; variant: string }[]
>()

export const getFieldToJSONSchema: (args: {
  editorConfig: SanitizedServerEditorConfig
  interfaceName?: string
}) => LexicalRichTextAdapter['jsonSchema'] = ({ editorConfig, interfaceName }) => {
  return ({
    collectionIDFieldTypes,
    config,
    field,
    i18n,
    interfaceNameDefinitions,
    schemaPurpose,
    typeStringDefinitions,
    variant = 'output',
  }) => {
    // Step 1: build the schema for every node type allowed in this field.

    typeStringDefinitions.add(CORE_LEXICAL_TYPE_STRING)

    const nodeJsonSchemaArgs: JSONSchemaArgs = {
      collectionIDFieldTypes,
      config,
      // Each element node needs its children typed using the union node type recursively
      elementNodeSchema: (args) =>
        elementNodeSchema({
          ...args,
          nodeUnionRef: {
            $ref: `#/$defs/${NODE_UNION_NAME_PLACEHOLDER}`,
          },
        }),
      field,
      i18n,
      interfaceNameDefinitions,
      nodeUnionName: NODE_UNION_NAME_PLACEHOLDER,
      schemaPurpose,
      typeStringDefinitions,
      variant,
    }

    const builtInNodeSchemas: JSONSchema4[] = [
      textNodeJSONSchema(nodeJsonSchemaArgs),
      tabNodeJSONSchema(nodeJsonSchemaArgs),
      lineBreakNodeJSONSchema(nodeJsonSchemaArgs),
      paragraphNodeJSONSchema(nodeJsonSchemaArgs),
    ]
    const featureNodes = editorConfig.features.nodes.filter((node) => node.jsonSchema)
    const featureNodeSchemas = featureNodes.map((node) => node.jsonSchema!(nodeJsonSchemaArgs))
    const nodeSchemas: JSONSchema4[] = [...builtInNodeSchemas, ...featureNodeSchemas]

    // Relationship and upload nodes list every eligible collection unless filtered, so they're
    // hashed by their filter to keep the name when collections are added. The node type keeps two
    // nodes with equal keys apart.
    const nodeHashInputs: unknown[] = [
      ...builtInNodeSchemas,
      ...featureNodes.map((node, index) => {
        const hashKey = getJSONSchemaHashKey(node.jsonSchema!)
        return hashKey
          ? {
              type: 'with' in node.node ? node.node.replace.getType() : node.node.getType(),
              hashKey: hashKey({ ...nodeJsonSchemaArgs, schema: featureNodeSchemas[index]! }),
            }
          : featureNodeSchemas[index]
      }),
    ]
    const rootSchemaWithPlaceholder = rootNodeJSONSchema(nodeJsonSchemaArgs)

    // Step 2: get the final node union name, then replace the placeholder
    // in both the union members and the root node.
    //
    // See JSDocs for `NODE_UNION_NAME_PLACEHOLDER` for why we use a placeholder and hashing.
    const nodeUnionJson = JSON.stringify({ oneOf: nodeSchemas })

    // Replacing the placeholders resolves the union name and any feature-derived sibling names in
    // one pass. Sibling names get the hash, or the union name for a named editor.
    const replacePlaceholders = (schemaString: string, unionName: string, siblingSuffix: string) =>
      JSON.parse(
        schemaString
          .replaceAll(NODE_UNION_NAME_PLACEHOLDER, () => unionName)
          .replaceAll(NODE_UNION_HASH_PLACEHOLDER, () => siblingSuffix),
      ) as JSONSchema4

    let nodeUnionName: string
    let siblingSuffix: string

    // Features can register per-editor definitions during node-schema build (e.g. a link node's
    // custom `LexicalLinkFields_<hash>`), keyed by the not-yet-resolved hash placeholder. The node
    // union only `$ref`s them, so their content isn't in `nodeUnionJson` - two editors with the same
    // nodes but different feature config (e.g. different custom link fields) would otherwise hash
    // identically and overwrite each other's definition. To avoid that, include that content into the hash too.
    const pendingDefinitions = [...interfaceNameDefinitions.entries()]
      .filter(([key]) => key.includes(NODE_UNION_HASH_PLACEHOLDER))
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))

    if (interfaceName) {
      let namedUnions = namedNodeUnions.get(interfaceNameDefinitions)
      if (!namedUnions) {
        namedUnions = []
        namedNodeUnions.set(interfaceNameDefinitions, namedUnions)
      }
      const generatesSameTypes = (name: string): boolean =>
        isSameShape(
          interfaceNameDefinitions.get(name)!,
          replacePlaceholders(nodeUnionJson, name, name),
        ) &&
        pendingDefinitions.every(([key, schema]) => {
          const existing = interfaceNameDefinitions.get(
            key.replaceAll(NODE_UNION_HASH_PLACEHOLDER, () => name),
          )
          return (
            existing !== undefined &&
            isSameShape(existing, replacePlaceholders(JSON.stringify(schema), name, name))
          )
        })
      const aliasTarget = namedUnions.find(
        (union) =>
          union.variant === variant &&
          union.interfaceName !== interfaceName &&
          generatesSameTypes(union.name),
      )?.name

      if (aliasTarget) {
        nodeUnionName = registerExplicitInterface({
          // Without `tsType`, the TypeScript generator merges the alias into its target and
          // never emits it, so the alias name would be undefined.
          getSchema: () => ({ $ref: `#/$defs/${aliasTarget}`, tsType: aliasTarget }),
          interfaceName,
          interfaceNameDefinitions,
          variant,
        })
        siblingSuffix = aliasTarget
        for (const [key] of pendingDefinitions) {
          interfaceNameDefinitions.delete(key)
        }
      } else {
        nodeUnionName = registerExplicitInterface({
          getSchema: (name) => replacePlaceholders(nodeUnionJson, name, name),
          interfaceName,
          interfaceNameDefinitions,
          variant,
        })
        siblingSuffix = nodeUnionName
        if (
          !namedUnions.some(
            (union) =>
              union.name === nodeUnionName &&
              union.interfaceName === interfaceName &&
              union.variant === variant,
          )
        ) {
          namedUnions.push({ name: nodeUnionName, interfaceName, variant })
        }
      }
    } else {
      const hashInput = JSON.stringify(
        pendingDefinitions.length
          ? { definitions: pendingDefinitions, oneOf: nodeHashInputs }
          : { oneOf: nodeHashInputs },
      )

      const hash = createHash('sha256').update(hashInput).digest('hex').slice(0, 8).toUpperCase()

      // Distinguish an input node union from an output one with an `_Input` suffix - unless an
      // identical output union already exists (a relationship-free editor whose input == output), in
      // which case share it. The content hash means differing unions split and identical ones merge.
      const sharesOutputUnion =
        variant === 'input' && interfaceNameDefinitions.has(`LexicalNodes_${hash}`)
      siblingSuffix = variant === 'input' && !sharesOutputUnion ? `${hash}_Input` : hash
      nodeUnionName = `LexicalNodes_${siblingSuffix}`
      const nodeUnionSchema = replacePlaceholders(nodeUnionJson, nodeUnionName, siblingSuffix)
      const existingNodeUnion = interfaceNameDefinitions.get(nodeUnionName)
      if (
        existingNodeUnion &&
        JSON.stringify(existingNodeUnion) !== JSON.stringify(nodeUnionSchema)
      ) {
        throw new InvalidConfiguration(
          `interfaceName "${nodeUnionName}" is also the name generated for a lexical editor without an interfaceName. Give the editor a different interfaceName.`,
        )
      }
      interfaceNameDefinitions.set(nodeUnionName, nodeUnionSchema)
    }

    // Resolve placeholders left in feature-registered definitions so Map keys
    // and `$ref` targets line up.
    for (const [oldKey, schema] of [...interfaceNameDefinitions.entries()]) {
      const newKey = oldKey.replaceAll(NODE_UNION_HASH_PLACEHOLDER, () => siblingSuffix)
      const resolvedSchema = replacePlaceholders(
        JSON.stringify(schema),
        nodeUnionName,
        siblingSuffix,
      )
      if (newKey !== oldKey) {
        interfaceNameDefinitions.delete(oldKey)
      }
      interfaceNameDefinitions.set(newKey, resolvedSchema)
    }

    return replacePlaceholders(
      JSON.stringify(rootSchemaWithPlaceholder),
      nodeUnionName,
      siblingSuffix,
    )
  }
}
