import type { JSONSchema4 } from 'json-schema'
import type {
  DataFromCollectionSlug,
  IDTypeForCollectionSlug,
  JsonObject,
  TypedUploadCollection,
  UploadCollectionSlug,
} from 'payload'

import { createHash } from 'crypto'
import { fieldsToJSONSchema, flattenAllFields } from 'payload'

import type { LexicalElementFormat } from '../../../types/nodeTypes.js'
import type { JSONSchemaArgs, JSONSchemaFn, JSONSchemaHashKeyFn } from '../../typesServer.js'
import type { UploadFeatureServerProps } from './index.js'

import { formatSchema, versionSchema } from '../../../types/jsonSchemaHelpers.js'
import { getCollectionFilterHashKey } from '../../relationship/shared/filterEnabledRelationshipCollections.js'

export type UploadData<TFields extends JsonObject = JsonObject> = {
  [TCollectionSlug in UploadCollectionSlug]: {
    fields: TFields
    /** ID of this upload node — NOT the linked document's ID. */
    id: string
    relationTo: TCollectionSlug
    /** Either the document ID or the full populated document. */
    value: IDTypeForCollectionSlug<TCollectionSlug> | TypedUploadCollection[TCollectionSlug]
  }
}[UploadCollectionSlug]

/** @internal Adds a pending state to `UploadData`. */
export type Internal_UploadData<TFields extends JsonObject = JsonObject> = {
  pending?: {
    /** Bulk upload form ID. */
    formID: string
    /** `src` of the image DOM element. */
    src: string
  }
} & UploadData<TFields>

export type SerializedUploadNode<
  TSlugs extends UploadCollectionSlug = UploadCollectionSlug,
  TFields = { [k: string]: unknown },
> = {
  [TSlug in TSlugs]: {
    relationTo: TSlug
    value: DataFromCollectionSlug<TSlug> | IDTypeForCollectionSlug<TSlug>
  }
}[TSlugs] & {
  fields: TFields
  format: LexicalElementFormat
  id: string
  type: 'upload'
  /** @deprecated Ignored when loading. Typed as required only to match Lexical's types: rich text sent through the API, CLI or MCP may not contain it. */
  version: number
}

/** MUST stay byte-for-byte in sync with the runtime `SerializedUploadNode` declared above. */
const SERIALIZED_UPLOAD_NODE_TS = `export type SerializedUploadNode<TSlugs extends keyof Config['collections'], TFields = { [k: string]: unknown }> = {
  type: 'upload';
  format: LexicalElementFormat;
  id: string;
  /** @deprecated Ignored when loading. Typed as required only to match Lexical's types: rich text sent through the API, CLI or MCP may not contain it. */
  version: number;
  fields: TFields;
} & {
  [TSlug in TSlugs]: {
    relationTo: TSlug;
    value: Config['collections'][TSlug]['id'] | Config['collections'][TSlug];
  };
}[TSlugs];`

/** Input variant of `SerializedUploadNode`: `value` is ID-only (you only ever write an ID). */
const SERIALIZED_UPLOAD_NODE_INPUT_TS = `export type SerializedUploadNodeInput<TSlugs extends keyof Config['collections'], TFields = { [k: string]: unknown }> = {
  type: 'upload';
  format: LexicalElementFormat;
  id: string;
  /** @deprecated Ignored when loading. Typed as required only to match Lexical's types: rich text sent through the API, CLI or MCP may not contain it. */
  version: number;
  fields: TFields;
} & {
  [TSlug in TSlugs]: {
    relationTo: TSlug;
    value: Config['collections'][TSlug]['id'];
  };
}[TSlugs];`

const hashUploadFields = (schema: JSONSchema4): string =>
  createHash('sha256').update(JSON.stringify(schema)).digest('hex').slice(0, 8).toUpperCase()

/** Schema of the extra fields configured for `slug`, or `undefined` when it has none. */
const getExtraFieldsSchema = ({
  slug,
  args,
  props,
}: {
  args: JSONSchemaArgs
  props: UploadFeatureServerProps
  slug: string
}): JSONSchema4 | undefined => {
  const flattenedExtra = flattenAllFields({ fields: props?.collections?.[slug]?.fields ?? [] })
  if (flattenedExtra.length === 0) {
    return undefined
  }

  const {
    collectionIDFieldTypes,
    config,
    i18n,
    interfaceNameDefinitions,
    typeStringDefinitions,
    variant,
  } = args
  const { properties, required } = config
    ? fieldsToJSONSchema({
        collectionIDFieldTypes,
        config,
        fields: flattenedExtra,
        i18n,
        interfaceNameDefinitions,
        typeStringDefinitions,
        variant,
      })
    : { properties: {}, required: [] }

  return { type: 'object', additionalProperties: false, properties, required }
}

export const createUploadNodeJSONSchema =
  (props: UploadFeatureServerProps): JSONSchemaFn =>
  (args) => {
    const { collectionIDFieldTypes, interfaceNameDefinitions, typeStringDefinitions, variant } =
      args
    const isInput = variant === 'input'
    typeStringDefinitions.add(isInput ? SERIALIZED_UPLOAD_NODE_INPUT_TS : SERIALIZED_UPLOAD_NODE_TS)
    const { enabledCollectionSlugs } = props

    // Configured extra fields are registered as their own interface and referenced here, so the
    // generated TypeScript keeps them - the node-level `tsType` would otherwise erase `fields` to
    // `{ [k: string]: unknown }`. Mirrors how LinkFeature handles custom link fields.
    //
    // Each collection gets its own `SerializedUploadNode<'slug', Fields>` instantiation so the
    // generated union correctly pairs each `relationTo` with its own fields type. A single
    // `SerializedUploadNode<'a' | 'b', AFields | BFields>` would lose that pairing.
    const perCollectionTsTypes: string[] = []
    const collectionVariants: JSONSchema4[] = enabledCollectionSlugs.map((slug) => {
      const idType: 'number' | 'string' = collectionIDFieldTypes[slug] ?? 'string'
      const extraFieldsSchema = getExtraFieldsSchema({ slug, args, props })

      let fieldsSchema: JSONSchema4 = extraFieldsSchema ?? {
        type: 'object',
        additionalProperties: false,
        properties: {},
        required: [],
      }
      let fieldsTypeName: string | undefined
      if (extraFieldsSchema) {
        fieldsTypeName = `LexicalUploadFields_${hashUploadFields(extraFieldsSchema)}`
        interfaceNameDefinitions.set(fieldsTypeName, extraFieldsSchema)
        fieldsSchema = { $ref: `#/$defs/${fieldsTypeName}` }
      }

      const uploadTsName = isInput ? 'SerializedUploadNodeInput' : 'SerializedUploadNode'
      perCollectionTsTypes.push(
        fieldsTypeName
          ? `${uploadTsName}<'${slug}', ${fieldsTypeName}>`
          : `${uploadTsName}<'${slug}'>`,
      )

      return {
        type: 'object',
        additionalProperties: false,
        properties: {
          id: { type: 'string' },
          type: { type: 'string', const: 'upload' },
          fields: fieldsSchema,
          format: formatSchema,
          relationTo: { type: 'string', const: slug },
          value: isInput
            ? { type: idType, description: 'The uploaded file ID.' }
            : {
                description:
                  'The uploaded file by ID (string or number). Populated to the full upload document when read at depth > 0.',
                oneOf: [{ type: idType }, { $ref: `#/$defs/${slug}` }],
              },
          version: versionSchema,
        },
        required: ['fields', 'format', 'id', 'relationTo', 'type', 'value'],
      }
    })

    let schema: JSONSchema4
    if (collectionVariants.length === 0) {
      // Fallback when no enabled upload collections.
      schema = {
        type: 'object',
        additionalProperties: true,
        properties: {
          type: { type: 'string', const: 'upload' },
          version: versionSchema,
        },
        required: ['type'],
      }
    } else {
      const baseSchema: JSONSchema4 =
        collectionVariants.length === 1 ? collectionVariants[0]! : { oneOf: collectionVariants }
      schema = { ...baseSchema, tsType: perCollectionTsTypes.join(' | ') }
    }

    return schema
  }

export const createUploadNodeJSONSchemaHashKey =
  (props: UploadFeatureServerProps): JSONSchemaHashKeyFn =>
  (args) => ({
    ...getCollectionFilterHashKey(props),
    extraFields: props.enabledCollectionSlugs.flatMap((slug) => {
      const schema = getExtraFieldsSchema({ slug, args, props })
      return schema ? [{ slug, schema }] : []
    }),
    variant: args.variant,
  })
