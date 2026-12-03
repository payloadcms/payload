import type { JSONSchema4 } from 'json-schema'

import { isSameShape, registerExplicitInterface } from 'payload'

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
import { elementNodeSchema } from './jsonSchemaHelpers.js'

/**
 * The node union is named after the editor's `interfaceName`. The node schemas reference the
 * union, and an input union only gets its own `<name>Input` name when it differs from the output
 * one, so they're built with a placeholder that's replaced once the name is known. Features can
 * name per-editor definitions after the union by putting `nodeUnionName` in their key, e.g.
 * `${nodeUnionName}LinkFields`.
 *
 * Nested editors build their schemas while the outer one is building, so every build gets its own
 * placeholder.
 */
let placeholderCount = 0

/**
 * Node unions registered per definitions map. An editor that generates the same types under
 * another `interfaceName` becomes a `$ref` to the first one, so the content is emitted once (in
 * TypeScript, `type PageNodes = PostNodes`).
 */
const namedNodeUnions = new WeakMap<
  Map<string, JSONSchema4>,
  { interfaceName: string; suffix: string; variant: string }[]
>()

export const getFieldToJSONSchema: (args: {
  editorConfig: SanitizedServerEditorConfig
  interfaceName: string
}) => LexicalRichTextAdapter['jsonSchema'] = ({ editorConfig, interfaceName }) => {
  return ({
    collectionIDFieldTypes,
    config,
    field,
    i18n,
    interfaceNameDefinitions,
    typeStringDefinitions,
    variant = 'output',
  }) => {
    // Step 1: build the schema for every node type allowed in this field.

    typeStringDefinitions.add(CORE_LEXICAL_TYPE_STRING)

    const placeholder = `__LEXICAL_NODE_UNION_${placeholderCount++}__`

    const nodeJsonSchemaArgs: JSONSchemaArgs = {
      collectionIDFieldTypes,
      config,
      // Each element node needs its children typed using the union node type recursively
      elementNodeSchema: (args) =>
        elementNodeSchema({
          ...args,
          nodeUnionRef: {
            $ref: `#/$defs/${placeholder}`,
          },
        }),
      field,
      i18n,
      interfaceNameDefinitions,
      nodeUnionName: placeholder,
      typeStringDefinitions,
      variant,
    }

    const nodeSchemas: JSONSchema4[] = [
      textNodeJSONSchema(nodeJsonSchemaArgs),
      tabNodeJSONSchema(nodeJsonSchemaArgs),
      lineBreakNodeJSONSchema(nodeJsonSchemaArgs),
      paragraphNodeJSONSchema(nodeJsonSchemaArgs),
      ...editorConfig.features.nodes
        .filter((node) => node.jsonSchema)
        .map((node) => node.jsonSchema!(nodeJsonSchemaArgs)),
    ]
    const rootSchemaWithPlaceholder = rootNodeJSONSchema(nodeJsonSchemaArgs)

    // Step 2: get the final node union name, then replace the placeholder everywhere it was used.

    const nodeUnionJson = JSON.stringify({ oneOf: nodeSchemas })

    // Definitions that features named after the union, e.g. custom link fields. Longest first, so
    // a key is never replaced inside a longer one.
    const editorDefinitions = [...interfaceNameDefinitions.entries()]
      .filter(([key]) => key.includes(placeholder))
      .sort(([a], [b]) => b.length - a.length)
    for (const [key] of editorDefinitions) {
      interfaceNameDefinitions.delete(key)
    }

    // Input definitions that differ from the output ones get an `Input` suffix, e.g.
    // `ArticleNodesLinkFieldsInput`.
    const nameFor = (key: string, suffix: string, unionName = interfaceName) =>
      `${key.replaceAll(placeholder, () => unionName)}${suffix}`

    const resolveNames = (schemaString: string, suffix: string, unionName = interfaceName) =>
      JSON.parse(
        editorDefinitions
          .reduce(
            (result, [key]) => result.replaceAll(key, () => nameFor(key, suffix, unionName)),
            schemaString,
          )
          .replaceAll(placeholder, () => nameFor(placeholder, suffix, unionName)),
      ) as JSONSchema4

    const resolveDefinitions = (
      suffix: string,
      unionName = interfaceName,
    ): [string, JSONSchema4][] => [
      [nameFor(placeholder, suffix, unionName), resolveNames(nodeUnionJson, suffix, unionName)],
      ...editorDefinitions.map(([key, schema]): [string, JSONSchema4] => [
        nameFor(key, suffix, unionName),
        resolveNames(JSON.stringify(schema), suffix, unionName),
      ]),
    ]

    const isRegistered = (definitions: [string, JSONSchema4][]) =>
      definitions.every(([name, schema]) => {
        const existing = interfaceNameDefinitions.get(name)
        return existing !== undefined && isSameShape(existing, schema)
      })

    let namedUnions = namedNodeUnions.get(interfaceNameDefinitions)
    if (!namedUnions) {
      namedUnions = []
      namedNodeUnions.set(interfaceNameDefinitions, namedUnions)
    }
    const aliasTarget = namedUnions.find(
      (union) =>
        union.variant === variant &&
        union.interfaceName !== interfaceName &&
        isRegistered(resolveDefinitions(union.suffix, union.interfaceName)),
    )

    if (aliasTarget) {
      const targetNames = resolveDefinitions(aliasTarget.suffix, aliasTarget.interfaceName).map(
        ([name]) => name,
      )
      resolveDefinitions(aliasTarget.suffix).forEach(([name], index) => {
        registerExplicitInterface({
          // Without `tsType`, the TypeScript generator merges the alias into its target and
          // never emits it, so the alias name would be undefined.
          getSchema: () => ({ $ref: `#/$defs/${targetNames[index]}`, tsType: targetNames[index] }),
          interfaceName: name,
          interfaceNameDefinitions,
          variant: 'output',
        })
      })
    }

    // The input union shares the output one only if it's identical, including the definitions
    // named after it.
    const sharesOutputUnion = variant === 'input' && isRegistered(resolveDefinitions(''))
    const suffix = aliasTarget
      ? aliasTarget.suffix
      : variant === 'input' && !sharesOutputUnion
        ? 'Input'
        : ''

    if (!aliasTarget) {
      for (const [name, schema] of resolveDefinitions(suffix)) {
        registerExplicitInterface({
          getSchema: () => schema,
          interfaceName: name,
          interfaceNameDefinitions,
          variant: 'output',
        })
      }
      namedUnions.push({ interfaceName, suffix, variant })
    }

    // Resolve placeholders left in other feature-registered definitions so `$ref` targets line up.
    for (const [name, schema] of interfaceNameDefinitions) {
      const schemaString = JSON.stringify(schema)
      if (schemaString.includes(placeholder)) {
        interfaceNameDefinitions.set(name, resolveNames(schemaString, suffix))
      }
    }

    return resolveNames(JSON.stringify(rootSchemaWithPlaceholder), suffix)
  }
}
