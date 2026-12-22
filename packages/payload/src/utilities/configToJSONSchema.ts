import type { I18n } from '@payloadcms/translations'
import type { JSONSchema4, JSONSchema4TypeName } from 'json-schema'

import { createHash } from 'crypto'

import type { Auth } from '../auth/types.js'
import type { SanitizedCollectionConfig } from '../collections/config/types.js'
import type { SanitizedConfig } from '../config/types.js'
import type { FieldAffectingData, FlattenedField, Option } from '../fields/config/types.js'
import type { SanitizedGlobalConfig } from '../globals/config/types.js'

import { InvalidConfiguration } from '../errors/InvalidConfiguration.js'
import { MissingEditorProp } from '../errors/MissingEditorProp.js'
import { fieldAffectsData, fieldIsVirtual } from '../fields/config/types.js'
import { generateJobsJSONSchemas } from '../queues/config/generateJobsJSONSchemas.js'
import {
  getTransformStateObjectSchema,
  getTransformStateSchema,
} from '../uploads/transformState/transformStateSchema.js'
import { flattenAllFields } from './flattenAllFields.js'
import { formatNames, toWords } from './formatLabels.js'
import { getCollectionIDFieldTypes } from './getCollectionIDFieldTypes.js'
import { optionsAreEqual } from './optionsAreEqual.js'

/** Read (`output`) vs write (`input`) shape: `input` is what `create`/`update` accept. */
export type SchemaVariant = 'input' | 'output'

/** Discovery describes what to send. Validation checks submitted data, including existing content. */
export type SchemaPurpose = 'discovery' | 'validation'

// Virtual fields (computed) and join fields (derived from the inverse relationship) are read-only.
const fieldIsInputExcluded = (field: FlattenedField): boolean =>
  field.type === 'join' || fieldIsVirtual(field)

const fieldIsRequired = (field: FlattenedField): boolean => {
  const isConditional = Boolean(field?.admin && field?.admin?.condition)
  if (isConditional) {
    return false
  }

  const isMarkedRequired = 'required' in field && field.required === true
  if (fieldAffectsData(field) && isMarkedRequired) {
    return true
  }

  // if any subfields are required, this field is required
  if ('fields' in field && field.type !== 'array') {
    return field.flattenedFields.some((subField) => fieldIsRequired(subField))
  }

  return false
}

function buildOptionEnums(options: Option[]): string[] {
  return options.map((option) => {
    if (typeof option === 'object' && 'value' in option) {
      return option.value
    }

    return option
  })
}

function generateEntitySchemas(
  entities: (SanitizedCollectionConfig | SanitizedGlobalConfig)[],
): JSONSchema4 {
  const properties = [...entities].reduce(
    (acc, { slug }) => {
      acc[slug] = {
        $ref: `#/$defs/${slug}`,
      }

      return acc
    },
    {} as Record<string, JSONSchema4>,
  )

  return {
    type: 'object',
    additionalProperties: false,
    properties,
    required: Object.keys(properties),
  }
}

function generateEntitySelectSchemas(
  entities: (SanitizedCollectionConfig | SanitizedGlobalConfig)[],
): JSONSchema4 {
  const properties = [...entities].reduce(
    (acc, { slug }) => {
      acc[slug] = {
        $ref: `#/$defs/${slug}_select`,
      }

      return acc
    },
    {} as Record<string, JSONSchema4>,
  )

  return {
    type: 'object',
    additionalProperties: false,
    properties,
    required: Object.keys(properties),
  }
}

function generateEntityInputSchemas(
  entities: (SanitizedCollectionConfig | SanitizedGlobalConfig)[],
): JSONSchema4 {
  const properties = [...entities].reduce(
    (acc, { slug }) => {
      acc[slug] = {
        $ref: `#/$defs/${slug}_input`,
      }

      return acc
    },
    {} as Record<string, JSONSchema4>,
  )

  return {
    type: 'object',
    additionalProperties: false,
    properties,
    required: Object.keys(properties),
  }
}

function generateCollectionJoinsSchemas(collections: SanitizedCollectionConfig[]): JSONSchema4 {
  const properties = [...collections].reduce<Record<string, JSONSchema4>>(
    (acc, { slug, joins, polymorphicJoins }) => {
      const schema = {
        type: 'object',
        additionalProperties: false,
        properties: {},
        required: [] as string[],
      } satisfies JSONSchema4

      for (const collectionSlug in joins) {
        for (const join of joins[collectionSlug]!) {
          ;(schema.properties as any)[join.joinPath] = {
            type: 'string',
            enum: [collectionSlug],
          }
          schema.required.push(join.joinPath)
        }
      }

      for (const join of polymorphicJoins) {
        ;(schema.properties as any)[join.joinPath] = {
          type: 'string',
          enum: join.field.collection,
        }
        schema.required.push(join.joinPath)
      }

      if (Object.keys(schema.properties).length > 0) {
        acc[slug] = schema
      }

      return acc
    },
    {},
  )

  return {
    type: 'object',
    additionalProperties: false,
    properties,
    required: Object.keys(properties),
  }
}

const widgetWidths = ['x-small', 'small', 'medium', 'large', 'x-large', 'full'] as const

function getAllowedWidgetWidths({
  maxWidth,
  minWidth,
}: {
  maxWidth?: (typeof widgetWidths)[number]
  minWidth?: (typeof widgetWidths)[number]
}): string[] {
  const minIndex = minWidth ? widgetWidths.indexOf(minWidth) : 0
  const maxIndex = maxWidth ? widgetWidths.indexOf(maxWidth) : widgetWidths.length - 1

  if (minIndex === -1 || maxIndex === -1 || minIndex > maxIndex) {
    return [...widgetWidths]
  }

  return widgetWidths.slice(minIndex, maxIndex + 1)
}

function generateWidgetSchemas({
  collectionIDFieldTypes,
  config,
  forceInlineBlocks,
  i18n,
  interfaceNameDefinitions,
  typeStringDefinitions,
}: {
  collectionIDFieldTypes: { [key: string]: 'number' | 'string' }
  config: SanitizedConfig
  forceInlineBlocks?: boolean
  i18n?: I18n
  interfaceNameDefinitions: Map<string, JSONSchema4>
  typeStringDefinitions: Set<string>
}): {
  definitions: Record<string, JSONSchema4>
  schema: JSONSchema4
} {
  const widgets = config.admin?.dashboard?.widgets ?? []
  const definitions: Record<string, JSONSchema4> = {}
  const properties: Record<string, JSONSchema4> = {}

  for (const widget of widgets) {
    const definition = `${widget.slug}_widget`
    const widthEnum = getAllowedWidgetWidths({
      maxWidth: widget.maxWidth,
      minWidth: widget.minWidth,
    })
    let dataSchema: JSONSchema4

    if (widget.fields?.length) {
      const widgetFieldSchemas = fieldsToJSONSchema({
        collectionIDFieldTypes,
        config,
        fields: flattenAllFields({ fields: widget.fields }),
        forceInlineBlocks,
        i18n,
        interfaceNameDefinitions,
        typeStringDefinitions,
      })

      dataSchema = {
        type: 'object',
        additionalProperties: false,
        ...widgetFieldSchemas,
      }
    } else {
      dataSchema = {
        type: 'object',
        additionalProperties: true,
      }
    }

    definitions[definition] = {
      type: 'object',
      additionalProperties: false,
      properties: {
        data: dataSchema,
        width: {
          type: 'string',
          enum: widthEnum,
        },
      },
      required: ['width'],
    }

    properties[widget.slug] = {
      $ref: `#/$defs/${definition}`,
    }
  }

  return {
    definitions,
    schema: {
      type: 'object',
      additionalProperties: false,
      properties,
      required: Object.keys(properties),
    },
  }
}

function generateLocaleEntitySchemas(localization: SanitizedConfig['localization']): JSONSchema4 {
  if (localization && 'locales' in localization && localization?.locales) {
    const localesFromConfig = localization?.locales

    const locales = [...localesFromConfig].map((locale) => {
      return locale.code
    }, [])

    return {
      type: 'string',
      enum: locales,
    }
  }

  return {
    type: 'null',
  }
}

function generateFallbackLocaleEntitySchemas(
  localization: SanitizedConfig['localization'],
): JSONSchema4 {
  if (localization && 'localeCodes' in localization && localization?.localeCodes) {
    const localeCodes = [...localization.localeCodes].map((localeCode) => {
      return localeCode
    }, [])

    return {
      oneOf: [
        { type: 'string', enum: ['false', 'none', 'null'] },
        { type: 'boolean', enum: [false] },
        { type: 'null' },
        { type: 'string', enum: localeCodes },
        { type: 'array', items: { type: 'string', enum: localeCodes } },
      ],
    }
  }

  return {
    type: 'null',
  }
}

function generateAuthEntitySchemas(entities: SanitizedCollectionConfig[]): JSONSchema4 {
  const properties: JSONSchema4[] = [...entities]
    .filter(({ auth }) => Boolean(auth))
    .map(({ slug }) => {
      return { $ref: `#/$defs/${slug}` }
    }, {})

  return {
    oneOf: properties,
  }
}

/**
 * Generates the JSON Schema for database configuration
 *
 * @example { db: idType: string }
 */
function generateDbEntitySchema(config: SanitizedConfig): JSONSchema4 {
  const defaultIDType: JSONSchema4 =
    config.db?.defaultIDType === 'number' ? { type: 'number' } : { type: 'string' }

  return {
    type: 'object',
    additionalProperties: false,
    properties: {
      defaultIDType,
    },
    required: ['defaultIDType'],
  }
}

/**
 * Returns a JSON Schema Type with 'null' added if the field is not required.
 */
export function withNullableJSONSchemaType(
  fieldType: JSONSchema4TypeName,
  isRequired: boolean,
): JSONSchema4TypeName | JSONSchema4TypeName[] {
  const fieldTypes = [fieldType]
  if (isRequired) {
    return fieldType
  }
  fieldTypes.push('null')
  return fieldTypes
}

function entityOrFieldToJsDocs({
  entity,
  i18n,
}: {
  entity: FlattenedField | SanitizedCollectionConfig | SanitizedGlobalConfig
  i18n?: I18n
}): string | undefined {
  let description: string | undefined = undefined
  if (entity?.admin?.description) {
    if (typeof entity?.admin?.description === 'string') {
      description = entity?.admin?.description
    } else if (typeof entity?.admin?.description === 'object') {
      if (entity?.admin?.description?.en) {
        description = entity?.admin?.description?.en
      } else if (entity?.admin?.description?.[i18n!.language]) {
        description = entity?.admin?.description?.[i18n!.language]
      }
    } else if (typeof entity?.admin?.description === 'function' && i18n) {
      // do not evaluate description functions for generating JSDocs. The output of
      // those can differ depending on where and when they are called, creating
      // inconsistencies in the generated JSDocs.
    }
  }
  return description
}

type ConfigToJSONSchemaOptions = {
  forceInlineBlocks?: boolean
}

export type FieldsToJSONSchemaArgs = {
  /**
   * Used for relationship fields, to determine whether to use a string or
   * number type for the ID. While there is a default ID field type set by
   * the db adapter, they can differ on a collection-level if they have
   * custom ID fields.
   */
  collectionIDFieldTypes: { [key: string]: 'number' | 'string' }
  config?: SanitizedConfig
  fields: FlattenedField[]
  /**
   * If true, blocks are inlined into each `block` field instead of being
   * lifted to a top-level definition. Used by the MCP plugin.
   */
  forceInlineBlocks?: boolean
  i18n?: I18n
  /** Allows you to define new top-level interfaces that can be re-used in the output schema. */
  interfaceNameDefinitions: Map<string, JSONSchema4>
  /** Omitted for general schema and TypeScript generation. */
  schemaPurpose?: SchemaPurpose
  /**
   * Allows you to append raw TS source to `payload-types.ts`. Identical
   * strings de-dupe naturally, so the same helper written from many fields
   * ends up emitted once.
   */
  typeStringDefinitions: Set<string>
  variant?: SchemaVariant
}

export function fieldsToJSONSchema({
  collectionIDFieldTypes,
  config,
  fields,
  forceInlineBlocks,
  i18n,
  interfaceNameDefinitions,
  schemaPurpose,
  typeStringDefinitions,
  variant = 'output',
}: FieldsToJSONSchemaArgs): {
  properties: {
    [k: string]: JSONSchema4
  }
  required: string[]
} {
  const requiredFieldNames = new Set<string>()

  // Registers a named-interface (group/tab/array/select) def and returns its `$ref` name. For input,
  // shares the read-shaped def when byte-identical; otherwise registers an `Input`-suffixed twin so
  // the write shape doesn't collide with the read one.
  const registerNamedInterface = (name: string, schema: JSONSchema4): string => {
    // json-schema-to-typescript names a type after its `title`, so a json field's own schema
    // title is replaced with the registered name.
    const withTitle = (key: string): JSONSchema4 =>
      schema.title === undefined ? schema : { ...schema, title: key }

    let registeredName: string
    if (variant === 'input') {
      const outputDef = interfaceNameDefinitions.get(name)
      if (outputDef && isSameShape(outputDef, withTitle(name))) {
        return name
      }
      const inputName = `${name}Input`
      claimInterfaceName(interfaceNameDefinitions, inputName, withTitle(inputName), name)
      markExplicitInterfaceName(interfaceNameDefinitions, inputName)
      registeredName = inputName
    } else {
      claimInterfaceName(interfaceNameDefinitions, name, withTitle(name), name)
      markExplicitInterfaceName(interfaceNameDefinitions, name)
      registeredName = name
    }
    retitleJsonValueDefinition(interfaceNameDefinitions, [
      registeredName,
      ...rawTypeNamesFrom(typeStringDefinitions),
    ])
    return registeredName
  }

  // Names claimed before this call (by an earlier fragment sharing the map)
  // may already own the shared definition's title.
  retitleJsonValueDefinition(interfaceNameDefinitions, [
    ...rawTypeNamesFrom(typeStringDefinitions),
    ...(explicitInterfaceNames.get(interfaceNameDefinitions) ?? []),
    ...[...interfaceNameDefinitions.keys()].filter((key) => key !== jsonValueDefinitionKey),
  ])

  return {
    properties: Object.fromEntries(
      fields.reduce((fieldSchemas, field, index) => {
        if (variant === 'input' && fieldIsInputExcluded(field)) {
          return fieldSchemas
        }

        const hasDefaultValue = 'defaultValue' in field && field.defaultValue !== undefined
        // `isRequired` only controls nullability (a non-required field gets `| null`). It does not
        // change between variants, so e.g. a defaulted field stays non-null on input.
        const isRequired = fieldAffectsData(field) && fieldIsRequired(field)
        // `isOptionalOnInput` controls the `?`: on input, defaulted fields can be omitted.
        const isOptionalOnInput = variant === 'input' && hasDefaultValue

        const fieldDescription = entityOrFieldToJsDocs({ entity: field, i18n })
        const baseFieldSchema: JSONSchema4 = {}
        if (fieldDescription) {
          baseFieldSchema.description = fieldDescription
        }

        let fieldSchema: JSONSchema4

        switch (field.type) {
          case 'array': {
            fieldSchema = {
              ...baseFieldSchema,
              type: withNullableJSONSchemaType('array', isRequired),
              items: {
                type: 'object',
                additionalProperties: false,
                ...fieldsToJSONSchema({
                  collectionIDFieldTypes,
                  config,
                  fields: field.flattenedFields,
                  forceInlineBlocks,
                  i18n,
                  interfaceNameDefinitions,
                  schemaPurpose,
                  typeStringDefinitions,
                  variant,
                }),
              },
            }

            if (field.interfaceName) {
              fieldSchema = {
                $ref: `#/$defs/${registerNamedInterface(field.interfaceName, fieldSchema)}`,
              }
            }
            break
          }
          case 'blocks': {
            // Check for a case where no blocks are provided.
            // We need to generate an empty array for this case, note that JSON schema 4 doesn't support empty arrays
            // so the best we can get is `unknown[]`
            const hasBlocks = Boolean(field.blocks.length)

            fieldSchema = {
              ...baseFieldSchema,
              type: withNullableJSONSchemaType('array', isRequired),
              items: hasBlocks
                ? {
                    oneOf: field.blocks.map((blockOrReference) => {
                      const block =
                        typeof blockOrReference === 'string'
                          ? config?.blocks?.find((b) => b.slug === blockOrReference)
                          : blockOrReference

                      if (!block) {
                        return {}
                      }

                      const blockFieldSchemas = fieldsToJSONSchema({
                        collectionIDFieldTypes,
                        config,
                        fields: block.flattenedFields,
                        forceInlineBlocks,
                        i18n,
                        interfaceNameDefinitions,
                        schemaPurpose,
                        typeStringDefinitions,
                        variant,
                      })

                      const blockSchema: JSONSchema4 = {
                        type: 'object',
                        additionalProperties: false,
                        properties: {
                          ...blockFieldSchemas.properties,
                          blockType: {
                            const: block.slug,
                          },
                        },
                        required: ['blockType', ...blockFieldSchemas.required],
                      }

                      return forceInlineBlocks
                        ? blockSchema
                        : {
                            $ref: `#/$defs/${registerBlockInterface(block, blockSchema, interfaceNameDefinitions, variant)}`,
                          }
                    }),
                  }
                : {},
            }
            break
          }
          case 'checkbox': {
            fieldSchema = {
              ...baseFieldSchema,
              type: withNullableJSONSchemaType('boolean', isRequired),
            }
            break
          }
          case 'code':
          case 'date':
          case 'email':
          case 'slug':
          case 'textarea': {
            fieldSchema = {
              ...baseFieldSchema,
              type: withNullableJSONSchemaType('string', isRequired),
            }
            break
          }

          case 'group': {
            if (fieldAffectsData(field)) {
              fieldSchema = {
                ...baseFieldSchema,
                type: 'object',
                additionalProperties: false,
                ...fieldsToJSONSchema({
                  collectionIDFieldTypes,
                  config,
                  fields: field.flattenedFields,
                  forceInlineBlocks,
                  i18n,
                  interfaceNameDefinitions,
                  schemaPurpose,
                  typeStringDefinitions,
                  variant,
                }),
              }

              if (field.interfaceName) {
                fieldSchema = {
                  $ref: `#/$defs/${registerNamedInterface(field.interfaceName, fieldSchema)}`,
                }
              }
            }
            break
          }

          case 'join': {
            let items: JSONSchema4

            if (Array.isArray(field.collection)) {
              items = {
                oneOf: field.collection.map((collection) => ({
                  type: 'object',
                  additionalProperties: false,
                  properties: {
                    relationTo: {
                      const: collection,
                    },
                    value: {
                      oneOf: [
                        {
                          type: collectionIDFieldTypes[collection],
                        },
                        {
                          $ref: `#/$defs/${collection}`,
                        },
                      ],
                    },
                  },
                  required: ['collectionSlug', 'value'],
                })),
              }
            } else {
              items = {
                oneOf: [
                  {
                    type: collectionIDFieldTypes[field.collection],
                  },
                  {
                    $ref: `#/$defs/${field.collection}`,
                  },
                ],
              }
            }

            fieldSchema = {
              ...baseFieldSchema,
              type: 'object',
              additionalProperties: false,
              properties: {
                docs: {
                  type: 'array',
                  items,
                },
                hasNextPage: { type: 'boolean' },
                totalDocs: { type: 'number' },
              },
            }
            break
          }

          case 'json': {
            const configuredSchema = field.jsonSchema?.schema

            // Payload's own session metadata is an object-or-null of JSON
            // values. Its configured schema says `additionalProperties: true`,
            // which compiles to `[k: string]: unknown` and breaks the auth
            // document's serialisability the same way a plain JSON field did
            // (#19783), so type generation references `JsonValue` for the
            // values instead. The field's own schema is left alone: runtime
            // validation and discovery/validation schemas keep it as written.
            // Only the exact built-in schema under its own uri is rewritten,
            // so a user schema that shares the names is preserved.
            const isSessionMetadata =
              !schemaPurpose &&
              field.jsonSchema?.uri === 'payload://session-metadata' &&
              configuredSchema !== undefined &&
              isSameShape(configuredSchema, {
                type: ['object', 'null'],
                additionalProperties: true,
              })

            // A plain JSON field is a JSON value. Reference the shared
            // recursive `JsonValue` definition so the generated type is
            // serialisable (fixes #19783) instead of `{ [k: string]: unknown }`.
            fieldSchema = isSessionMetadata
              ? {
                  ...(configuredSchema.description
                    ? { description: configuredSchema.description }
                    : {}),
                  type: ['object', 'null'],
                  additionalProperties: { $ref: `#/$defs/${jsonValueDefinitionKey}` },
                }
              : configuredSchema || {
                  ...baseFieldSchema,
                  $ref: `#/$defs/${jsonValueDefinitionKey}`,
                }

            // The `_transforms` schema above is rewritten for type generation:
            // its open object is split into an `allOf` intersection so the
            // generated type compiles, and declared value schemas are made
            // serialisable. Read as JSON Schema that split rejects the
            // transformer-owned keys it means to allow, and undoing it cannot
            // tell Payload's split from an intersection a transformer declared
            // itself. Discovery/validation schemas get the original runtime
            // schema instead, declared shapes included. Only Payload's
            // generated field is substituted, identified by its uri and the
            // exact schema Payload generated for it: a user field that merely
            // shares the `_transforms`/`UploadTransforms` names, or an explicit
            // override of the upload field's schema, keeps its own schema.
            if (
              schemaPurpose &&
              field.jsonSchema?.uri === 'payload://upload-transforms' &&
              configuredSchema !== undefined &&
              isSameShape(
                configuredSchema,
                getTransformStateSchema({ transformers: config?.upload.transformers ?? [] }),
              )
            ) {
              fieldSchema = {
                anyOf: [
                  getTransformStateObjectSchema({
                    transformers: config?.upload.transformers ?? [],
                  }),
                  { type: 'null' },
                ],
              }
            }

            // Register the shared definition in the caller's map, so a schema
            // assembled from this fragment and its definitions resolves the
            // reference instead of dangling.
            if (schemaHasRef(fieldSchema, `#/$defs/${jsonValueDefinitionKey}`)) {
              registerJsonValueDefinition(interfaceNameDefinitions, typeStringDefinitions)
            }

            if (field.interfaceName && configuredSchema) {
              fieldSchema = {
                $ref: `#/$defs/${registerNamedInterface(field.interfaceName, fieldSchema)}`,
              }
            }

            break
          }

          case 'number': {
            if (field.hasMany === true) {
              fieldSchema = {
                ...baseFieldSchema,
                type: withNullableJSONSchemaType('array', isRequired),
                items: { type: 'number' },
              }
            } else {
              fieldSchema = {
                ...baseFieldSchema,
                type: withNullableJSONSchemaType('number', isRequired),
              }
            }
            break
          }

          case 'point': {
            fieldSchema = {
              ...baseFieldSchema,
              type: withNullableJSONSchemaType('array', isRequired),
              items: [
                {
                  type: 'number',
                },
                {
                  type: 'number',
                },
              ],
              maxItems: 2,
              minItems: 2,
            }
            break
          }

          case 'radio': {
            fieldSchema = {
              ...baseFieldSchema,
              type: withNullableJSONSchemaType('string', isRequired),
              enum: buildOptionEnums(field.options),
            }

            if (field.interfaceName) {
              fieldSchema = {
                $ref: `#/$defs/${registerNamedInterface(field.interfaceName, fieldSchema)}`,
              }
            }

            break
          }
          case 'relationship':
          case 'upload': {
            // Read: an ID or the populated doc. Input: only the ID, so drop the `$ref`.
            const relationValueSchema = (relation: string): JSONSchema4 =>
              variant === 'input'
                ? { type: collectionIDFieldTypes[relation] }
                : {
                    oneOf: [
                      { type: collectionIDFieldTypes[relation] },
                      { $ref: `#/$defs/${relation}` },
                    ],
                  }

            if (Array.isArray(field.relationTo)) {
              if (field.hasMany) {
                fieldSchema = {
                  ...baseFieldSchema,
                  type: withNullableJSONSchemaType('array', isRequired),
                  items: {
                    oneOf: field.relationTo.map((relation) => {
                      return {
                        type: 'object',
                        additionalProperties: false,
                        properties: {
                          relationTo: {
                            const: relation,
                          },
                          value: relationValueSchema(relation),
                        },
                        required: ['value', 'relationTo'],
                      }
                    }),
                  },
                }
              } else {
                fieldSchema = {
                  ...baseFieldSchema,
                  oneOf: field.relationTo.map((relation) => {
                    return {
                      type: withNullableJSONSchemaType('object', isRequired),
                      additionalProperties: false,
                      properties: {
                        relationTo: {
                          const: relation,
                        },
                        value: relationValueSchema(relation),
                      },
                      required: ['value', 'relationTo'],
                    }
                  }),
                }
              }
            } else if (field.hasMany) {
              fieldSchema = {
                ...baseFieldSchema,
                type: withNullableJSONSchemaType('array', isRequired),
                items:
                  variant === 'input'
                    ? { type: collectionIDFieldTypes[field.relationTo] }
                    : {
                        oneOf: [
                          {
                            type: collectionIDFieldTypes[field.relationTo],
                          },
                          {
                            $ref: `#/$defs/${field.relationTo}`,
                          },
                        ],
                      },
              }
            } else if (variant === 'input') {
              fieldSchema = {
                ...baseFieldSchema,
                type: withNullableJSONSchemaType(
                  collectionIDFieldTypes[field.relationTo]!,
                  isRequired,
                ),
              }
            } else {
              fieldSchema = {
                ...baseFieldSchema,
                oneOf: [
                  {
                    type: withNullableJSONSchemaType(
                      collectionIDFieldTypes[field.relationTo]!,
                      isRequired,
                    ),
                  },
                  { $ref: `#/$defs/${field.relationTo}` },
                ],
              }
            }

            break
          }
          case 'richText': {
            if (!field?.editor) {
              throw new MissingEditorProp(field) // while we allow disabling editor functionality, you should not have any richText fields defined if you do not have an editor
            }
            if (typeof field.editor === 'function') {
              throw new Error('Attempted to access unsanitized rich text editor.')
            }
            if (field.editor.jsonSchema) {
              fieldSchema = {
                ...baseFieldSchema,
                ...field.editor.jsonSchema({
                  collectionIDFieldTypes,
                  config,
                  field,
                  i18n,
                  interfaceNameDefinitions,
                  isRequired,
                  schemaPurpose,
                  typeStringDefinitions,
                  variant,
                }),
              }
              retitleJsonValueDefinition(
                interfaceNameDefinitions,
                rawTypeNamesFrom(typeStringDefinitions),
              )
            } else {
              // Maintain backwards compatibility with existing rich text editors
              fieldSchema = {
                ...baseFieldSchema,
                type: withNullableJSONSchemaType('array', isRequired),
                items: {
                  type: 'object',
                },
              }
            }

            break
          }

          case 'select': {
            const optionEnums = buildOptionEnums(field.options)
            // We get the previous field to check for a date in the case of a timezone select
            // This works because timezone selects are always inserted right after a date with 'timezone: true'
            const previousField = fields?.[index - 1]
            const isTimezoneField =
              previousField?.type === 'date' && previousField.timezone && field.name.includes('_tz')

            // Check if the timezone field's options match the global config's supported timezones
            const hasMatchingGlobalTimezones =
              isTimezoneField &&
              config &&
              optionsAreEqual(field.options, config.admin?.timezones?.supportedTimezones)

            // Timezone selects should reference the supportedTimezones definition
            // only if the field's options match the global config
            if (isTimezoneField && hasMatchingGlobalTimezones) {
              fieldSchema = {
                $ref: `#/$defs/supportedTimezones`,
              }
            } else {
              if (field.hasMany) {
                fieldSchema = {
                  ...baseFieldSchema,
                  type: withNullableJSONSchemaType('array', isRequired),
                  items: {
                    type: 'string',
                  },
                }
                if (optionEnums?.length) {
                  ;(fieldSchema.items as JSONSchema4).enum = optionEnums
                }
              } else {
                fieldSchema = {
                  ...baseFieldSchema,
                  type: withNullableJSONSchemaType('string', isRequired),
                }
                if (optionEnums?.length) {
                  fieldSchema.enum = optionEnums
                }
              }

              if (field.interfaceName) {
                fieldSchema = {
                  $ref: `#/$defs/${registerNamedInterface(field.interfaceName, fieldSchema)}`,
                }
              }
              break
            }

            break
          }
          case 'tab': {
            fieldSchema = {
              ...baseFieldSchema,
              type: 'object',
              additionalProperties: false,
              ...fieldsToJSONSchema({
                collectionIDFieldTypes,
                config,
                fields: field.flattenedFields,
                forceInlineBlocks,
                i18n,
                interfaceNameDefinitions,
                schemaPurpose,
                typeStringDefinitions,
                variant,
              }),
            }

            if (field.interfaceName) {
              fieldSchema = {
                $ref: `#/$defs/${registerNamedInterface(field.interfaceName, fieldSchema)}`,
              }
            }
            break
          }

          case 'text':
            if (field.hasMany === true) {
              fieldSchema = {
                ...baseFieldSchema,
                type: withNullableJSONSchemaType('array', isRequired),
                items: { type: 'string' },
              }
            } else {
              fieldSchema = {
                ...baseFieldSchema,
                type: withNullableJSONSchemaType('string', isRequired),
              }
            }
            break

          default: {
            break
          }
        }

        if ('jsonSchema' in field && Array.isArray(field.jsonSchema)) {
          for (const schema of field.jsonSchema) {
            fieldSchema = schema({ jsonSchema: fieldSchema!, variant })
          }
        }

        if (fieldSchema! && fieldAffectsData(field)) {
          if (isRequired && !isOptionalOnInput && fieldSchema.required !== false) {
            requiredFieldNames.add(field.name)
          }

          // Let transforms see the original editor schema. Keep nullability on the field
          // so required and optional JSON fields can share the same definition.
          if (
            variant === 'input' &&
            schemaPurpose !== 'discovery' &&
            !isRequired &&
            (field.type === 'json' || field.type === 'richText')
          ) {
            const schema = field.type === 'json' ? field.jsonSchema?.schema : fieldSchema
            if (schema && !schemaIncludesNull({ schema })) {
              fieldSchema = { anyOf: [fieldSchema, { type: 'null' }] }
            }
          }

          fieldSchemas.set(field.name, fieldSchema)
        }

        return fieldSchemas
      }, new Map<string, JSONSchema4>()),
    ),
    required: Array.from(requiredFieldNames),
  }
}

// This function is part of the public API and is exported through payload/utilities
export function entityToJSONSchema(
  config: SanitizedConfig,
  entity: SanitizedCollectionConfig | SanitizedGlobalConfig,
  interfaceNameDefinitions: Map<string, JSONSchema4>,
  defaultIDType: 'number' | 'text',
  typeStringDefinitions: Set<string>,
  collectionIDFieldTypes?: { [key: string]: 'number' | 'string' },
  i18n?: I18n,
  forceInlineBlocks?: boolean,
  variant: SchemaVariant = 'output',
  schemaPurpose?: SchemaPurpose,
): JSONSchema4 {
  if (!collectionIDFieldTypes) {
    collectionIDFieldTypes = getCollectionIDFieldTypes({ config, defaultIDType })
  }

  const isInput = variant === 'input'

  const baseTitle = entity.typescript?.interface
    ? entity.typescript.interface
    : formatNames(entity.slug).singular
  const title = isInput ? `${baseTitle}Input` : baseTitle

  let mutableFields = [...entity.flattenedFields]

  // `required: true` keeps `id` non-null. On input it's made optional further below (it's dropped
  // from `required`) so you can omit it or pass a custom ID, but it's still never `null`.
  const idField: FieldAffectingData = {
    name: 'id',
    type: defaultIDType as 'text',
    required: true,
  }
  const customIdField = mutableFields.find((field) => field.name === 'id') as FieldAffectingData

  if (customIdField && customIdField.type !== 'group' && customIdField.type !== 'tab') {
    mutableFields = mutableFields.map((field) =>
      field === customIdField ? { ...field, required: true } : field,
    )
  } else {
    mutableFields.unshift(idField)
  }

  if (isInput) {
    // Timestamps are managed by Payload. `_status` remains because create/update accept it.
    mutableFields = mutableFields.filter(
      (field) => field.name !== 'createdAt' && field.name !== 'updatedAt',
    )
  } else if ('timestamps' in entity && entity.timestamps !== false) {
    // mark timestamp fields required
    mutableFields = mutableFields.map((field) => {
      if (field.name === 'createdAt' || field.name === 'updatedAt') {
        return {
          ...field,
          required: true,
        }
      }
      return field
    })
  }

  if (
    'auth' in entity &&
    entity.auth &&
    (!entity.auth?.disableLocalStrategy ||
      (typeof entity.auth?.disableLocalStrategy === 'object' &&
        entity.auth.disableLocalStrategy.enableFields))
  ) {
    mutableFields.push({
      name: 'password',
      type: 'text',
    })
  }

  const isAuthCollection = 'auth' in entity && entity.auth

  const fieldsSchema = fieldsToJSONSchema({
    collectionIDFieldTypes,
    config,
    fields: mutableFields,
    forceInlineBlocks,
    i18n,
    interfaceNameDefinitions,
    schemaPurpose,
    typeStringDefinitions,
    variant,
  })

  // On input, `id` is optional (omit it, or pass a custom ID). Removing it from `required` makes
  // it optional without making it nullable.
  if (isInput && Array.isArray(fieldsSchema.required)) {
    fieldsSchema.required = fieldsSchema.required.filter((name) => name !== 'id')
  }

  // The `User`-union discriminator (read-side, e.g. `req.user`); not part of create/update data.
  if (isAuthCollection && !isInput) {
    fieldsSchema.properties = {
      ...fieldsSchema.properties,
      collection: { type: 'string', enum: [entity.slug] },
    }
    fieldsSchema.required = [...(fieldsSchema.required || []), 'collection']
  }

  const jsonSchema: JSONSchema4 = {
    type: 'object',
    additionalProperties: false,
    title,
    ...fieldsSchema,
  }

  const entityDescription = entityOrFieldToJsDocs({ entity, i18n })

  if (entityDescription) {
    jsonSchema.description = entityDescription
  }

  retitleJsonValueDefinition(interfaceNameDefinitions, [
    title,
    ...(explicitInterfaceNames.get(interfaceNameDefinitions) ?? []),
    ...rawTypeNamesFrom(typeStringDefinitions),
    ...[...interfaceNameDefinitions.keys()].filter((key) => key !== jsonValueDefinitionKey),
    ...schemaTitlesFrom([
      jsonSchema,
      [...interfaceNameDefinitions.entries()]
        .filter(([key]) => key !== jsonValueDefinitionKey)
        .map(([, definition]) => definition),
    ]),
  ])

  return jsonSchema
}

/**
 * Like {@link entityToJSONSchema}, but returns a standalone schema for one collection or global:
 * the entity plus only the `$defs` it actually uses, so it resolves on its own rather than
 * as part of the whole config schema.
 *
 * Relationship/upload `$ref`s to other collections are left in place - the caller handles those.
 * (The `input` variant reduces relationships to IDs, so only rich-text node `$defs` still ref them.)
 */
export function entityToStandaloneJSONSchema({
  config,
  defaultIDType,
  entity,
  i18n,
  schemaPurpose,
  variant = 'output',
}: {
  config: SanitizedConfig
  defaultIDType: 'number' | 'text'
  entity: SanitizedCollectionConfig | SanitizedGlobalConfig
  i18n?: I18n
  schemaPurpose?: SchemaPurpose
  variant?: SchemaVariant
}): JSONSchema4 {
  const definitions = new Map<string, JSONSchema4>()

  // entityToJSONSchema fills `definitions` with everything the fields reference (node unions, blocks).
  const schema = entityToJSONSchema(
    config,
    entity,
    definitions,
    defaultIDType,
    new Set(),
    undefined,
    i18n,
    true, // forceInlineBlocks
    variant,
    schemaPurpose,
  )

  // Timezone fields `$ref` supportedTimezones, which lives on the root config schema, so add it here.
  const supportedTimezones = config.admin?.timezones?.supportedTimezones
  if (
    supportedTimezones?.length &&
    schemaHasRef([schema, ...definitions.values()], '#/$defs/supportedTimezones')
  ) {
    definitions.set('supportedTimezones', timezonesToJSONSchema(supportedTimezones))
  }

  // Same reservation as root generation: a user definition under the shared
  // key would be overwritten by the shared definition. The definition the
  // fields registered for themselves is that shared definition, not a claim.
  const registeredJsonValue = definitions.get(jsonValueDefinitionKey)
  if (registeredJsonValue && !isJsonValueDefinition(registeredJsonValue)) {
    throw new InvalidConfiguration(
      `interfaceName "${jsonValueDefinitionKey}" is reserved for Payload's shared JsonValue definition. Give the field, block, task or workflow a different interfaceName.`,
    )
  }

  // JSON fields `$ref` the shared definition, so the standalone schema must carry it.
  if (
    !registeredJsonValue &&
    schemaHasRef([schema, ...definitions.values()], `#/$defs/${jsonValueDefinitionKey}`)
  ) {
    definitions.set(jsonValueDefinitionKey, createJsonValueSchema())
  }

  retitleJsonValueDefinition(definitions, [
    ...(explicitInterfaceNames.get(definitions) ?? []),
    ...[...definitions.keys()].filter((key) => key !== jsonValueDefinitionKey),
    ...(schema.title ? [schema.title] : []),
    ...schemaTitlesFrom([
      schema,
      [...definitions.entries()]
        .filter(([key]) => key !== jsonValueDefinitionKey)
        .map(([, definition]) => definition),
    ]),
  ])

  return {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    ...schema,
    $defs: Object.fromEntries(definitions),
  }
}

/**
 * Recursive function that returns true if
 * `node` has a `$ref` to `ref` somewhere inside it.
 * */
function schemaHasRef(node: unknown, ref: string): boolean {
  if (Array.isArray(node)) {
    return node.some((child) => schemaHasRef(child, ref))
  }
  if (node && typeof node === 'object') {
    const obj = node as Record<string, unknown>
    if (obj.$ref === ref) {
      return true
    }
    return Object.values(obj).some((value) => schemaHasRef(value, ref))
  }
  return false
}

export function fieldsToSelectJSONSchema({
  config,
  fields,
  interfaceNameDefinitions,
}: {
  config: SanitizedConfig
  fields: FlattenedField[]
  interfaceNameDefinitions: Map<string, JSONSchema4>
}): JSONSchema4 {
  const schema: JSONSchema4 = {
    type: 'object',
    additionalProperties: false,
    properties: {},
  }

  for (const field of fields) {
    switch (field.type) {
      case 'array':
      case 'group':
      case 'tab': {
        let fieldSchema: JSONSchema4 = fieldsToSelectJSONSchema({
          config,
          fields: field.flattenedFields,
          interfaceNameDefinitions,
        })

        if (field.interfaceName) {
          const definition = `${field.interfaceName}_select`
          interfaceNameDefinitions.set(definition, fieldSchema)
          markSelectInterfaceName(interfaceNameDefinitions, definition)

          fieldSchema = {
            $ref: `#/$defs/${definition}`,
          }
        }

        schema.properties![field.name] = {
          oneOf: [
            {
              type: 'boolean',
            },
            fieldSchema,
          ],
        }

        break
      }

      case 'blocks': {
        const blocksSchema: JSONSchema4 = {
          type: 'object',
          additionalProperties: false,
          properties: {},
        }

        for (const block of field.blocks) {
          if (typeof block === 'string') {
            continue // TODO
          }

          let blockSchema = fieldsToSelectJSONSchema({
            config,
            fields: block.flattenedFields,
            interfaceNameDefinitions,
          })

          if (block.interfaceName) {
            const definition = `${block.interfaceName}_select`
            interfaceNameDefinitions.set(definition, blockSchema)
            markSelectInterfaceName(interfaceNameDefinitions, definition)
            blockSchema = {
              $ref: `#/$defs/${definition}`,
            }
          }

          blocksSchema.properties![block.slug] = {
            oneOf: [
              {
                type: 'boolean',
              },
              blockSchema,
            ],
          }
        }

        schema.properties![field.name] = {
          oneOf: [
            {
              type: 'boolean',
            },
            blocksSchema,
          ],
        }

        break
      }

      default:
        schema.properties![field.name] = {
          type: 'boolean',
        }
        break
    }
  }

  return schema
}

const fieldType: JSONSchema4 = {
  type: 'string',
  required: false,
}
const generateAuthFieldTypes = ({
  type,
  loginWithUsername,
}: {
  loginWithUsername: Auth['loginWithUsername']
  type: 'forgotOrUnlock' | 'login' | 'register'
}): JSONSchema4 => {
  if (loginWithUsername) {
    switch (type) {
      case 'forgotOrUnlock': {
        if (loginWithUsername.allowEmailLogin) {
          // allow email or username for unlock/forgot-password
          return {
            additionalProperties: false,
            oneOf: [
              {
                additionalProperties: false,
                properties: { email: fieldType },
                required: ['email'],
              },
              {
                additionalProperties: false,
                properties: { username: fieldType },
                required: ['username'],
              },
            ],
          }
        } else {
          // allow only username for unlock/forgot-password
          return {
            additionalProperties: false,
            properties: { username: fieldType },
            required: ['username'],
          }
        }
      }

      case 'login': {
        if (loginWithUsername.allowEmailLogin) {
          // allow username or email and require password for login
          return {
            additionalProperties: false,
            oneOf: [
              {
                additionalProperties: false,
                properties: { email: fieldType, password: fieldType },
                required: ['email', 'password'],
              },
              {
                additionalProperties: false,
                properties: { password: fieldType, username: fieldType },
                required: ['username', 'password'],
              },
            ],
          }
        } else {
          // allow only username and password for login
          return {
            additionalProperties: false,
            properties: {
              password: fieldType,
              username: fieldType,
            },
            required: ['username', 'password'],
          }
        }
      }

      case 'register': {
        const requiredFields: ('email' | 'password' | 'username')[] = ['password']
        const properties: {
          email?: JSONSchema4['properties']
          password?: JSONSchema4['properties']
          username?: JSONSchema4['properties']
        } = {
          password: fieldType,
          username: fieldType,
        }

        if (loginWithUsername.requireEmail) {
          requiredFields.push('email')
        }
        if (loginWithUsername.requireUsername) {
          requiredFields.push('username')
        }
        if (loginWithUsername.requireEmail || loginWithUsername.allowEmailLogin) {
          properties.email = fieldType
        }

        return {
          additionalProperties: false,
          properties,
          required: requiredFields,
        }
      }
    }
  }

  // default email (and password for login/register)
  return {
    additionalProperties: false,
    properties: { email: fieldType, password: fieldType },
    required: ['email', 'password'],
  }
}

export function authCollectionToOperationsJSONSchema(
  config: SanitizedCollectionConfig,
): JSONSchema4 {
  const loginWithUsername = config.auth?.loginWithUsername
  const loginUserFields: JSONSchema4 = generateAuthFieldTypes({ type: 'login', loginWithUsername })
  const forgotOrUnlockUserFields: JSONSchema4 = generateAuthFieldTypes({
    type: 'forgotOrUnlock',
    loginWithUsername,
  })
  const registerUserFields: JSONSchema4 = generateAuthFieldTypes({
    type: 'register',
    loginWithUsername,
  })

  const properties: JSONSchema4['properties'] = {
    forgotPassword: forgotOrUnlockUserFields,
    login: loginUserFields,
    registerFirstUser: registerUserFields,
    unlock: forgotOrUnlockUserFields,
  }

  return {
    type: 'object',
    additionalProperties: false,
    properties,
    required: Object.keys(properties),
    title: `${formatNames(config.slug).singular}AuthOperations`,
  }
}

// Generates the JSON Schema for supported timezones
export function timezonesToJSONSchema(
  supportedTimezones: SanitizedConfig['admin']['timezones']['supportedTimezones'],
): JSONSchema4 {
  if (supportedTimezones.length === 0) {
    return {
      description: 'Supported timezones in IANA format.',
      tsType: 'never',
    }
  }

  return {
    description: 'Supported timezones in IANA format.',
    enum: supportedTimezones.map((timezone) =>
      typeof timezone === 'string' ? timezone : timezone.value,
    ),
  }
}

function generateAuthOperationSchemas(collections: SanitizedCollectionConfig[]): JSONSchema4 {
  const properties = collections.reduce(
    (acc, collection) => {
      if (collection.auth) {
        acc[collection.slug] = {
          $ref: `#/$defs/auth/${collection.slug}`,
        }
      }
      return acc
    },
    {} as Record<string, JSONSchema4>,
  )

  return {
    type: 'object',
    additionalProperties: false,
    properties,
    required: Object.keys(properties),
  }
}

const hashBlockSchema = (schema: JSONSchema4): string =>
  createHash('sha256').update(JSON.stringify(schema)).digest('hex').slice(0, 8).toUpperCase()

// Arrays whose order doesn't change the generated type.
const unorderedArrayKeys = new Set(['anyOf', 'enum', 'oneOf', 'required'])

// Objects whose keys are names, not schema keywords.
const schemaMapKeys = new Set(['$defs', 'definitions', 'patternProperties', 'properties'])

// What decides whether two schemas generate the same type. Descriptions only become comments, and
// key order and the order of `unorderedArrayKeys` don't matter. Keys inside `schemaMapKeys` are
// names, so one named `description` is kept, and `enum` and `const` values are data.
const toShape = (schema: unknown, isProperties = false): unknown => {
  if (Array.isArray(schema)) {
    return schema.map((item) => toShape(item))
  }
  if (!schema || typeof schema !== 'object') {
    return schema
  }
  const result: Record<string, unknown> = {}
  for (const key of Object.keys(schema).sort()) {
    const value = (schema as Record<string, unknown>)[key]
    if (isProperties) {
      result[key] = toShape(value)
    } else if (key === 'description') {
      continue
    } else if (key === 'const') {
      result[key] = value
    } else if (key === 'enum' && Array.isArray(value)) {
      result[key] = value.map((item) => JSON.stringify(item)).sort()
    } else if (unorderedArrayKeys.has(key) && Array.isArray(value)) {
      result[key] = value.map((item) => JSON.stringify(toShape(item))).sort()
    } else {
      result[key] = toShape(value, schemaMapKeys.has(key))
    }
  }
  return result
}

/** Whether two schemas generate the same type. */
export const isSameShape = (a: JSONSchema4, b: JSONSchema4): boolean =>
  JSON.stringify(toShape(a)) === JSON.stringify(toShape(b))

const blockMetadataKeys = new Set(['blockName', 'id'])

const withoutBlockMetadata = (schema: JSONSchema4): JSONSchema4 => ({
  ...schema,
  properties: {
    ...Object.fromEntries(
      Object.entries(schema.properties ?? {}).filter(([key]) => !blockMetadataKeys.has(key)),
    ),
    blockType: { const: (schema.properties?.blockType as JSONSchema4 | undefined)?.const },
  },
  required: Array.isArray(schema.required)
    ? schema.required.filter((key) => !blockMetadataKeys.has(key))
    : schema.required,
})

const interfaceNameCollisionError = (interfaceName: string): InvalidConfiguration =>
  new InvalidConfiguration(
    `interfaceName "${interfaceName}" is used for different shapes, so one of them would get the wrong type. Give each one a unique interfaceName. See https://payloadcms.com/docs/typescript/generating-types#naming-collisions`,
  )

// Names chosen with `interfaceName`, and the `_select` names generated from them, per definitions
// map, so a generated type with the same name as an explicit one can be reported.
const explicitInterfaceNames = new WeakMap<Map<string, JSONSchema4>, Set<string>>()
const selectInterfaceNames = new WeakMap<Map<string, JSONSchema4>, Set<string>>()

const addInterfaceName = (
  namesByDefinitions: WeakMap<Map<string, JSONSchema4>, Set<string>>,
  interfaceNameDefinitions: Map<string, JSONSchema4>,
  name: string,
): void => {
  let names = namesByDefinitions.get(interfaceNameDefinitions)
  if (!names) {
    names = new Set()
    namesByDefinitions.set(interfaceNameDefinitions, names)
  }
  names.add(name)
}

const markExplicitInterfaceName = (
  interfaceNameDefinitions: Map<string, JSONSchema4>,
  name: string,
): void => addInterfaceName(explicitInterfaceNames, interfaceNameDefinitions, name)

const markSelectInterfaceName = (
  interfaceNameDefinitions: Map<string, JSONSchema4>,
  name: string,
): void => addInterfaceName(selectInterfaceNames, interfaceNameDefinitions, name)

/**
 * Registers a named-interface definition. Registering the same shape again keeps the first one,
 * and registering a different shape under a taken name throws.
 */
const claimInterfaceName = (
  interfaceNameDefinitions: Map<string, JSONSchema4>,
  name: string,
  schema: JSONSchema4,
  interfaceName: string,
): void => {
  const existing = interfaceNameDefinitions.get(name)
  if (!existing) {
    interfaceNameDefinitions.set(name, schema)
    return
  }
  if (!isSameShape(existing, schema)) {
    throw interfaceNameCollisionError(interfaceName)
  }
}

/**
 * Registers a top-level definition under an explicit `interfaceName` and returns the name to
 * `$ref`, with the same rules as a field's `interfaceName`: registering the same shape again reuses
 * it, and a different shape throws. The `input` variant shares the output definition when they're
 * identical, and is registered as `<interfaceName>Input` otherwise.
 *
 * `getSchema` receives the final name, for schemas that reference themselves.
 */
export function registerExplicitInterface({
  getSchema,
  interfaceName,
  interfaceNameDefinitions,
  variant,
}: {
  getSchema: (name: string) => JSONSchema4
  interfaceName: string
  interfaceNameDefinitions: Map<string, JSONSchema4>
  variant: SchemaVariant
}): string {
  if (variant === 'input') {
    const outputDef = interfaceNameDefinitions.get(interfaceName)
    if (outputDef && isSameShape(outputDef, getSchema(interfaceName))) {
      return interfaceName
    }
    const inputName = `${interfaceName}Input`
    claimInterfaceName(interfaceNameDefinitions, inputName, getSchema(inputName), interfaceName)
    markExplicitInterfaceName(interfaceNameDefinitions, inputName)
    retitleJsonValueDefinition(interfaceNameDefinitions, [inputName])
    return inputName
  }
  claimInterfaceName(
    interfaceNameDefinitions,
    interfaceName,
    getSchema(interfaceName),
    interfaceName,
  )
  markExplicitInterfaceName(interfaceNameDefinitions, interfaceName)
  retitleJsonValueDefinition(interfaceNameDefinitions, [interfaceName])
  return interfaceName
}

/**
 * Registers a block's schema as a top-level definition and returns its name.
 *
 * The name is the block's `interfaceName`, or a PascalCase form of its slug. If a different block
 * already uses a slug-derived name, this one gets a content-hash suffix (`Hero_3F2A1B0C`) so the
 * two don't overwrite each other. An explicit `interfaceName` is used as is, so a different shape
 * under it throws instead. Registering the same block shape again reuses its name.
 *
 * The `input` variant adds an `Input` suffix (`HeroInput`) - unless the read-shaped def is already
 * registered with byte-identical content (a block with nothing that differs between input and
 * output), in which case it's shared as-is rather than emitting a redundant twin.
 */
export function registerBlockInterface(
  block: { interfaceName?: string; slug: string },
  blockSchema: JSONSchema4,
  interfaceNameDefinitions: Map<string, JSONSchema4>,
  variant: SchemaVariant = 'output',
): string {
  const rawName = block.interfaceName ?? toWords(block.slug, true)

  if (variant === 'input') {
    const outputDef = interfaceNameDefinitions.get(rawName)
    if (outputDef && hashBlockSchema(outputDef) === hashBlockSchema(blockSchema)) {
      return rawName
    }
  }

  const baseName = variant === 'input' ? `${rawName}Input` : rawName
  retitleJsonValueDefinition(interfaceNameDefinitions, [baseName])
  const existing = interfaceNameDefinitions.get(baseName)

  if (block.interfaceName) {
    markExplicitInterfaceName(interfaceNameDefinitions, baseName)
  }

  // The name is free - claim it.
  if (!existing) {
    interfaceNameDefinitions.set(baseName, blockSchema)
    return baseName
  }

  const hash = hashBlockSchema(blockSchema)

  // The same block shape is already registered under this name, so reuse it.
  if (hashBlockSchema(existing) === hash) {
    return baseName
  }

  if (block.interfaceName) {
    if (isSameShape(existing, blockSchema)) {
      return baseName
    }
    // The same block can generate a different `id`, `blockName` and `blockType` type somewhere
    // else, e.g. in a rich text editor, so only a block with different fields is a collision.
    if (!isSameShape(withoutBlockMetadata(existing), withoutBlockMetadata(blockSchema))) {
      throw interfaceNameCollisionError(block.interfaceName)
    }
  }

  // A different block already owns the name. Disambiguate this one with its hash.
  blockSchema.description = `Multiple blocks resolve to the \`${baseName}\` interface with different fields, so a content hash is appended to keep the generated types stable and unambiguous. Set a unique \`interfaceName\` on the block to choose the name yourself. See https://payloadcms.com/docs/typescript/generating-types#block-interface-name-collisions`

  const uniqueName = `${baseName}_${hash}`
  interfaceNameDefinitions.set(uniqueName, blockSchema)
  return uniqueName
}

/**
 * The `$defs` key of the shared `JsonValue` definition. `payload.`-prefixed
 * keys are reserved for Payload's own definitions. It is listed last in the
 * root `$defs` so no spread can replace it, and root and standalone
 * generation reject a user definition that claims it (a job task's
 * `interfaceName` is merged after, so listing order alone would not hold).
 */
const jsonValueDefinitionKey = 'payload.JsonValue'

/**
 * A recursive JSON value. Generated `json` fields reference this shared
 * definition (via `$ref: '#/$defs/payload.JsonValue'`) so the generated types use a
 * serialisable `JsonValue` instead of `unknown`.
 *
 * `json-schema-to-typescript` compiles it to
 * `string | number | boolean | null | JsonValue[] | { [k: string]: JsonValue }`,
 * which TanStack Start's `createServerFn` serialisability check accepts.
 * Before this, a plain `json` field compiled to
 * `{ [k: string]: unknown } | unknown[] | ...` and any server function
 * returning such a document failed `tsc` (fixes #19783).
 */
function createJsonValueSchema(title = 'JsonValue'): JSONSchema4 {
  // A fresh copy per generated schema: callers and `typescript.schema`
  // callbacks mutate the schema they are handed, and that must not leak
  // into the next root or standalone generation.
  return {
    anyOf: [
      { type: 'string' },
      { type: 'number' },
      { type: 'boolean' },
      { type: 'null' },
      { type: 'array', items: { $ref: `#/$defs/${jsonValueDefinitionKey}` } },
      { type: 'object', additionalProperties: { $ref: `#/$defs/${jsonValueDefinitionKey}` } },
    ],
    title,
  }
}

/** Whether a definition under the shared key is the shared definition itself. */
function isJsonValueDefinition(schema: JSONSchema4): boolean {
  return isSameShape({ ...schema, title: 'JsonValue' }, createJsonValueSchema())
}

/**
 * Registers the shared definition in a caller-supplied definitions map, so
 * fragments from `fieldsToJSONSchema`/`entityToJSONSchema` assemble into a
 * schema whose `payload.JsonValue` reference resolves. A different definition
 * already under the reserved key is a user claim on it, which root and
 * standalone generation reject; reject it here too rather than emit a
 * reference to the wrong shape.
 */
function registerJsonValueDefinition(
  interfaceNameDefinitions: Map<string, JSONSchema4>,
  typeStringDefinitions?: Set<string>,
): void {
  const existing = interfaceNameDefinitions.get(jsonValueDefinitionKey)
  if (!existing) {
    const title = chooseJsonValueTitle(
      new Set([
        ...(typeStringDefinitions ? rawTypeNamesFrom(typeStringDefinitions) : []),
        ...(explicitInterfaceNames.get(interfaceNameDefinitions) ?? []),
        ...[...interfaceNameDefinitions.keys()].filter((key) => key !== jsonValueDefinitionKey),
      ]),
    )
    interfaceNameDefinitions.set(jsonValueDefinitionKey, createJsonValueSchema(title))
  } else if (!isJsonValueDefinition(existing)) {
    throw new InvalidConfiguration(
      `interfaceName "${jsonValueDefinitionKey}" is reserved for Payload's shared JsonValue definition. Give the field, block, task or workflow a different interfaceName.`,
    )
  }
}

/**
 * Names declared by raw TypeScript appended to `payload-types.ts`. Indented,
 * unexported, `declare`, `enum` and `class` declarations declare the same
 * top-level names as the plain exported form, so the scanner has to
 * recognise them too.
 */
function rawTypeNamesFrom(typeStringDefinitions: Set<string>): Set<string> {
  return new Set(
    [...typeStringDefinitions].flatMap((source) =>
      [
        ...source.matchAll(
          /^[ \t]*(?:export[ \t]+)?(?:default[ \t]+)?(?:declare[ \t]+)?(?:const[ \t]+)?(?:abstract[ \t]+)?(?:interface|type|enum|class)[ \t]+([\w$]+)/gm,
        ),
      ].flatMap(([, name]) => (name ? [name] : [])),
    ),
  )
}

/**
 * The name `json-schema-to-typescript` generates for a schema title: it
 * strips accents, replaces characters that cannot appear in an identifier
 * with word breaks, and PascalCases the result (`json-value` compiles to
 * `JsonValue`). Mirrors its `toSafeString` so reserved titles match the
 * generated names.
 */
function compilerNameForTitle(title: string): string {
  const name = title
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/(^\s*[^a-z_$])|([^\w$])/gi, ' ')
    .replace(/^_[a-z]/g, (match) => match.toUpperCase())
    .replace(/_[a-z]/g, (match) => match.slice(1).toUpperCase())
    .replace(/([\d$]+[a-z])/gi, (match) => match.toUpperCase())
    .replace(/\s+([a-z])/gi, (match) => match.trim().toUpperCase())
    .replace(/\s/g, '')
  return name ? name[0]!.toUpperCase() + name.slice(1) : name
}

/**
 * Titles carried by schemas nested inside `node` — a json field's own schema
 * or an editor-returned schema can title itself `JsonValue` without an
 * `interfaceName`, and the compiler names the generated type after that
 * title, so both the title and its compiler-normalized form are reserved.
 * Data-bearing keywords are skipped at schema nodes: a `title` inside a
 * default or example value is data, not a schema title. Entries inside
 * schema maps (`properties`, `$defs`, ...) are schemas whatever they are
 * named, so a property called `enum` still contributes its title.
 */
function schemaTitlesFrom(
  node: unknown,
  titles: Set<string> = new Set(),
  seen: WeakSet<object> = new WeakSet(),
): Set<string> {
  if (Array.isArray(node)) {
    for (const child of node) {
      schemaTitlesFrom(child, titles, seen)
    }
  } else if (node && typeof node === 'object') {
    if (seen.has(node)) {
      return titles
    }
    seen.add(node)
    for (const [key, value] of Object.entries(node)) {
      if (key === 'title' && typeof value === 'string') {
        titles.add(value)
        titles.add(compilerNameForTitle(value))
      } else if (
        key === 'properties' ||
        key === 'patternProperties' ||
        key === '$defs' ||
        key === 'definitions' ||
        key === 'dependentSchemas'
      ) {
        if (value && typeof value === 'object') {
          for (const entrySchema of Object.values(value)) {
            schemaTitlesFrom(entrySchema, titles, seen)
          }
        }
      } else if (key !== 'const' && key !== 'default' && key !== 'enum' && key !== 'examples') {
        schemaTitlesFrom(value, titles, seen)
      }
    }
  }
  return titles
}

/**
 * Whether a title is unavailable: taken exactly, or a numbered variant of it
 * is. The compiler names a described `$ref` alias after the title plus a
 * number (`JsonValue1`), so a raw declaration of that name would duplicate it
 * in the output even when the title itself is free.
 */
function isJsonValueTitleTaken(takenTitles: Set<string>, title: string): boolean {
  return [...takenTitles].some(
    (taken) =>
      taken === title ||
      (taken.startsWith(title) && /^\d+$/.test(taken.slice(title.length))),
  )
}

/** The shared definition's title, avoiding every name already taken. */
function chooseJsonValueTitle(takenTitles: Set<string>): string {
  if (!isJsonValueTitleTaken(takenTitles, 'JsonValue')) {
    return 'JsonValue'
  }
  let title = 'PayloadJsonValue'
  for (let suffix = 1; isJsonValueTitleTaken(takenTitles, title); suffix++) {
    title = `PayloadJsonValue${suffix}`
  }
  return title
}

/**
 * Moves the registered shared definition to a free title if its current one
 * was claimed by an explicit `interfaceName`, another definition, or a raw
 * declaration. Without this the compiler renames one of the two, and a raw
 * declaration of that renamed name then duplicates it in the output.
 */
function retitleJsonValueDefinition(
  interfaceNameDefinitions: Map<string, JSONSchema4>,
  takenTitles: Iterable<string>,
): void {
  const definition = interfaceNameDefinitions.get(jsonValueDefinitionKey)
  if (!definition || !isJsonValueDefinition(definition)) {
    return
  }
  const taken = new Set(takenTitles)
  if (!definition.title || isJsonValueTitleTaken(taken, definition.title)) {
    definition.title = chooseJsonValueTitle(taken)
  }
}

/**
 * This is used for generating the TypeScript types (payload-types.ts) with the payload generate:types command.
 */
export function configToJSONSchema(
  config: SanitizedConfig,
  defaultIDType?: 'number' | 'text',
  i18n?: I18n,
  { forceInlineBlocks }: ConfigToJSONSchemaOptions = {},
): { jsonSchema: JSONSchema4; typeStringDefinitions: Set<string> } {
  // a mutable Map of top-level definitions in the generated JSON Schema.
  // - `array`/`group`/named-`tab` fields are registered here when they set
  //   `interfaceName` (otherwise they stay inline).
  // - `block` configs always register here via `registerBlockInterface`, keyed by
  //   `block.interfaceName` if set, else a PascalCase form of the slug (with a
  //   content-hash suffix when two different blocks resolve to the same name).
  const interfaceNameDefinitions: Map<string, JSONSchema4> = new Map()
  // a mutable Set for raw TS source to be appended to `payload-types.ts`.
  const typeStringDefinitions: Set<string> = new Set()

  //  Used for relationship fields, to determine whether to use a string or number type for the ID.
  const collectionIDFieldTypes = getCollectionIDFieldTypes({
    config,
    defaultIDType: defaultIDType!,
  })

  // Collections and Globals have to be moved to the top-level definitions as well. Reason: The top-level type will be the `Config` type - we don't want all collection and global
  // types to be inlined inside the `Config` type

  const entities: {
    entity: SanitizedCollectionConfig | SanitizedGlobalConfig
    type: 'collection' | 'global'
  }[] = [
    ...config.globals.map((global) => ({ type: 'global' as const, entity: global })),
    ...config.collections.map((collection) => ({
      type: 'collection' as const,
      entity: collection,
    })),
  ]

  const generateInputTypes = config.typescript?.generateInputTypes === true

  const entityDefinitions: { [k: string]: JSONSchema4 } = entities.reduce(
    (acc, { type, entity }) => {
      acc[entity.slug] = entityToJSONSchema(
        config,
        entity,
        interfaceNameDefinitions,
        defaultIDType!,
        typeStringDefinitions,
        collectionIDFieldTypes,
        i18n,
        forceInlineBlocks,
      )

      if (generateInputTypes) {
        acc[`${entity.slug}_input`] = entityToJSONSchema(
          config,
          entity,
          interfaceNameDefinitions,
          defaultIDType!,
          typeStringDefinitions,
          collectionIDFieldTypes,
          i18n,
          forceInlineBlocks,
          'input',
        )
      }

      const select = fieldsToSelectJSONSchema({
        config,
        fields: entity.flattenedFields,
        interfaceNameDefinitions,
      })

      if (type === 'global') {
        select.properties!.globalType = {
          type: 'boolean',
        }
      }

      acc[`${entity.slug}_select`] = {
        type: 'object',
        additionalProperties: false,
        ...select,
      }

      return acc
    },
    {} as Record<string, JSONSchema4>,
  )

  const timezoneDefinitions = timezonesToJSONSchema(config.admin.timezones.supportedTimezones)
  const widgetSchemas = generateWidgetSchemas({
    collectionIDFieldTypes,
    config,
    forceInlineBlocks,
    i18n,
    interfaceNameDefinitions,
    typeStringDefinitions,
  })

  const authOperationDefinitions = [...config.collections]
    .filter(({ auth }) => Boolean(auth))
    .reduce(
      (acc, authCollection) => {
        acc.auth[authCollection.slug] = authCollectionToOperationsJSONSchema(authCollection)
        return acc
      },
      { auth: {} as Record<string, JSONSchema4> },
    )

  const jobsSchemas = config.jobs
    ? generateJobsJSONSchemas(
        config,
        config.jobs,
        interfaceNameDefinitions,
        collectionIDFieldTypes,
        typeStringDefinitions,
        i18n,
      )
    : {}

  const blocksDefinition: JSONSchema4 | undefined = {
    type: 'object',
    additionalProperties: false,
    properties: {},
    required: [],
  }
  if (config?.blocks?.length) {
    for (const block of config.blocks) {
      const blockFieldSchemas = fieldsToJSONSchema({
        collectionIDFieldTypes,
        config,
        fields: block.flattenedFields,
        forceInlineBlocks,
        i18n,
        interfaceNameDefinitions,
        typeStringDefinitions,
      })

      const blockSchema: JSONSchema4 = {
        type: 'object',
        additionalProperties: false,
        properties: {
          ...blockFieldSchemas.properties,
          blockType: {
            const: block.slug,
          },
        },
        required: ['blockType', ...blockFieldSchemas.required],
      }

      blocksDefinition.properties![block.slug] = {
        $ref: `#/$defs/${registerBlockInterface(block, blockSchema, interfaceNameDefinitions)}`,
      }
      ;(blocksDefinition.required as string[]).push(block.slug)
    }
  }

  const explicitNames = explicitInterfaceNames.get(interfaceNameDefinitions)
  for (const { type, entity } of entities) {
    for (const key of [entity.slug, `${entity.slug}_input`]) {
      const entityInterfaceName = entityDefinitions[key]?.title
      if (entityInterfaceName && explicitNames?.has(entityInterfaceName)) {
        throw new InvalidConfiguration(
          `interfaceName "${entityInterfaceName}" is also the interface name of the "${entity.slug}" ${type}, so one of them would be renamed. Give the field a different interfaceName. See https://payloadcms.com/docs/typescript/generating-types#naming-collisions`,
        )
      }
    }
  }

  // No user definition may claim the shared JsonValue key: group/block
  // interface names land in `interfaceNameDefinitions`, task/workflow names
  // in the jobs definitions (merged after the root schema, so they would
  // replace it), and entity/widget keys are spread into the same `$defs`.
  const definitionKeys = [
    ...Object.keys(entityDefinitions),
    ...Object.keys(widgetSchemas.definitions),
    // The shared definition registers itself in this map; only a different
    // definition under its key is a user claim on it.
    ...[...interfaceNameDefinitions.entries()]
      .filter(
        ([key, definition]) => key !== jsonValueDefinitionKey || !isJsonValueDefinition(definition),
      )
      .map(([key]) => key),
    ...Object.keys(authOperationDefinitions),
    ...(jobsSchemas.definitions?.keys() ?? []),
  ]
  if (definitionKeys.includes(jsonValueDefinitionKey)) {
    throw new InvalidConfiguration(
      `interfaceName "${jsonValueDefinitionKey}" is reserved for Payload's shared JsonValue definition. Give the field, block, task or workflow a different interfaceName.`,
    )
  }

  // Types written as raw TypeScript are appended verbatim, so the compiler
  // cannot de-duplicate them against a generated title the way it does for
  // two schemas. The shared title therefore avoids raw declarations and
  // every generated or explicitly chosen name: if a group owns `JsonValue`,
  // the compiler would otherwise rename the shared definition to
  // `JsonValue1`, duplicating a raw declaration of that name.
  const rawTypeNames = rawTypeNamesFrom(typeStringDefinitions)
  const jsonValueTitle = chooseJsonValueTitle(
    new Set([
      'Config',
      'supportedTimezones',
      ...rawTypeNames,
      ...(explicitNames ?? []),
      ...[...interfaceNameDefinitions.keys()].filter((key) => key !== jsonValueDefinitionKey),
      ...Object.values(entityDefinitions).flatMap((definition) =>
        definition.title ? [definition.title] : [],
      ),
      ...Object.keys(widgetSchemas.definitions),
      ...Object.values(authOperationDefinitions.auth).flatMap((definition) =>
        definition.title ? [definition.title] : [],
      ),
      ...(jobsSchemas.definitions?.keys() ?? []),
      ...(selectInterfaceNames.get(interfaceNameDefinitions) ?? []),
      // Inline titles too: a json field's own schema or an editor-returned
      // schema titled `JsonValue` would otherwise push the shared
      // definition to `JsonValue1`, duplicating a raw declaration of it.
      ...schemaTitlesFrom([
        entityDefinitions,
        widgetSchemas.definitions,
        [...interfaceNameDefinitions.entries()]
          .filter(([key]) => key !== jsonValueDefinitionKey)
          .map(([, definition]) => definition),
        authOperationDefinitions,
        [...(jobsSchemas.definitions?.values() ?? [])],
      ]),
    ]),
  )

  // Definitions merged next to the named interfaces would replace them, and types written as raw
  // TypeScript would be declared twice.
  const generatedNames = new Set([
    'Config',
    'supportedTimezones',
    ...Object.keys(entityDefinitions),
    ...Object.keys(widgetSchemas.definitions),
    ...Object.keys(authOperationDefinitions),
    ...(jobsSchemas.definitions?.keys() ?? []),
    ...(selectInterfaceNames.get(interfaceNameDefinitions) ?? []),
    ...rawTypeNames,
  ])
  for (const name of explicitNames ?? []) {
    if (generatedNames.has(name)) {
      throw new InvalidConfiguration(
        `interfaceName "${name}" is also the name of a type or definition that Payload generates, so one of them would be replaced. Give the field a different interfaceName. See https://payloadcms.com/docs/typescript/generating-types#naming-collisions`,
      )
    }
  }

  let jsonSchema: JSONSchema4 = {
    $defs: {
      supportedTimezones: timezoneDefinitions,
      ...entityDefinitions,
      ...widgetSchemas.definitions,
      ...Object.fromEntries(interfaceNameDefinitions),
      ...authOperationDefinitions,
      // The shared `JsonValue` definition lives under its reserved key (see
      // `jsonValueDefinitionKey`), listed last so a user `interfaceName` can
      // never replace it — and it can never replace a user definition.
      [jsonValueDefinitionKey]: createJsonValueSchema(jsonValueTitle),
    },
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    additionalProperties: false,
    // These properties here will be very simple, as all the complexity is in the definitions. These are just the properties for the top-level `Config` type
    type: 'object',
    properties: {
      auth: generateAuthOperationSchemas(config.collections),
      blocks: blocksDefinition,
      collections: generateEntitySchemas(config.collections || []),
      collectionsJoins: generateCollectionJoinsSchemas(config.collections || []),
      collectionsSelect: generateEntitySelectSchemas(config.collections || []),
      db: generateDbEntitySchema(config),
      fallbackLocale: generateFallbackLocaleEntitySchemas(config.localization),
      globals: generateEntitySchemas(config.globals || []),
      globalsSelect: generateEntitySelectSchemas(config.globals || []),
      locale: generateLocaleEntitySchemas(config.localization),
      widgets: widgetSchemas.schema,
      ...(generateInputTypes
        ? {
            collectionsInput: generateEntityInputSchemas(config.collections || []),
            globalsInput: generateEntityInputSchemas(config.globals || []),
          }
        : {}),
      ...(config.typescript?.strictDraftTypes
        ? {
            strictDraftTypes: {
              type: 'boolean',
              const: true,
            },
          }
        : {}),
      user: generateAuthEntitySchemas(config.collections),
    },
    required: [
      'user',
      'locale',
      'fallbackLocale',
      'collections',
      'collectionsSelect',
      'collectionsJoins',
      'globalsSelect',
      ...(generateInputTypes ? ['collectionsInput', 'globalsInput'] : []),
      ...(config.typescript?.strictDraftTypes ? ['strictDraftTypes'] : []),
      'globals',
      'auth',
      'db',
      'jobs',
      'blocks',
      'widgets',
    ],
    title: 'Config',
  }

  if (jobsSchemas.definitions?.size) {
    for (const [key, value] of jobsSchemas.definitions) {
      jsonSchema.$defs![key] = value
    }
  }
  if (jobsSchemas.properties) {
    jsonSchema.properties!.jobs = {
      type: 'object',
      additionalProperties: false,
      properties: jobsSchemas.properties,
      required: ['tasks', 'workflows'],
    }
  }

  if (config?.typescript?.schema?.length) {
    for (const schema of config.typescript.schema) {
      jsonSchema = schema({ collectionIDFieldTypes, config, i18n: i18n!, jsonSchema })
    }
  }

  return { jsonSchema, typeStringDefinitions }
}

/**
 * Skip the null wrapper only for schemas known to accept null. An unresolved branch
 * could be a second match in a oneOf, so keep it distinct from a definite rejection.
 */
const schemaIncludesNull = ({ schema }: { schema: boolean | JSONSchema4 }): boolean | undefined => {
  if (typeof schema === 'boolean') {
    return schema
  }

  const hasNullType =
    schema.type === 'null' || (Array.isArray(schema.type) && schema.type.includes('null'))

  if (
    (schema.type && !hasNullType) ||
    (schema.enum && !schema.enum.includes(null)) ||
    ('const' in schema && schema.const !== null)
  ) {
    return false
  }

  if (schema.$ref || schema.not || schema.allOf || schema.if !== undefined) {
    return undefined
  }

  if (schema.anyOf) {
    const matches = schema.anyOf.map((child) => schemaIncludesNull({ schema: child }))

    if (!matches.includes(true)) {
      return matches.includes(undefined) ? undefined : false
    }
  }

  if (schema.oneOf) {
    const matches = schema.oneOf.map((child) => schemaIncludesNull({ schema: child }))

    return matches.includes(undefined) ? undefined : matches.filter(Boolean).length === 1
  }

  return true
}
