import type { JSONSchema4 } from 'json-schema'
import type {
  DataFromCollectionSlug,
  IDTypeForCollectionSlug,
  JsonObject,
  TypedUploadCollection,
  UploadCollectionSlug,
} from 'payload'

import { fieldsToJSONSchema, flattenAllFields, InvalidConfiguration, toWords } from 'payload'

import type { LexicalElementFormat } from '../../../types/nodeTypes.js'
import type { JSONSchemaFn } from '../../typesServer.js'
import type { UploadFeatureServerProps } from './index.js'

import { formatSchema, versionSchema } from '../../../types/jsonSchemaHelpers.js'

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

export const createUploadNodeJSONSchema =
  (props: UploadFeatureServerProps): JSONSchemaFn =>
  ({
    collectionIDFieldTypes,
    config,
    i18n,
    interfaceNameDefinitions,
    nodeUnionName,
    typeStringDefinitions,
    variant,
  }) => {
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
    const slugsByFieldsTypeName = new Map<string, string>()
    const collectionVariants: JSONSchema4[] = enabledCollectionSlugs.map((slug) => {
      const idType: 'number' | 'string' = collectionIDFieldTypes[slug] ?? 'string'
      const extraFields = props?.collections?.[slug]?.fields ?? []
      const flattenedExtra = flattenAllFields({ fields: extraFields })
      const extraFieldsSchema =
        flattenedExtra.length > 0 && config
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

      let fieldsSchema: JSONSchema4 = {
        type: 'object',
        additionalProperties: false,
        properties: extraFieldsSchema.properties,
        required: extraFieldsSchema.required,
      }
      let fieldsTypeName: string | undefined
      if (flattenedExtra.length > 0) {
        fieldsTypeName = `${nodeUnionName}${toWords(slug, true)}UploadFields`
        const otherSlug = slugsByFieldsTypeName.get(fieldsTypeName)
        if (otherSlug) {
          throw new InvalidConfiguration(
            `The "${otherSlug}" and "${slug}" collections would both name their upload fields "${toWords(slug, true)}UploadFields" in the generated types. Rename one of the collections.`,
          )
        }
        slugsByFieldsTypeName.set(fieldsTypeName, slug)
        interfaceNameDefinitions.set(fieldsTypeName, fieldsSchema)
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
