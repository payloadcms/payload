/* eslint-disable @typescript-eslint/no-explicit-any */
import type { I18n } from '@payloadcms/translations'
import type { JSONSchema4 } from 'json-schema'

import type { SanitizedCollectionConfig, TypeWithID } from '../collections/config/types.js'
import type { ImportMapGenerators, PayloadComponent, SanitizedConfig } from '../config/types.js'
import type { ValidationFieldError } from '../errors/ValidationError.js'
import type {
  Field,
  FieldAffectingData,
  RichTextField,
  RichTextFieldClient,
  Validate,
} from '../fields/config/types.js'
import type { SanitizedGlobalConfig } from '../globals/config/types.js'
import type { MergeInfo, RequestContext, TypedFallbackLocale } from '../index.js'
import type {
  BeforeValidateOperation,
  FieldOperation,
  JsonObject,
  PayloadRequest,
  PopulateType,
} from '../types/index.js'
import type { FieldsToJSONSchemaArgs } from '../utilities/configToJSONSchema.js'
import type { RichTextFieldClientProps, RichTextFieldServerProps } from './fields/RichText.js'
import type { FieldDiffClientProps, FieldDiffServerProps, FieldSchemaMap } from './types.js'

export type AfterReadRichTextHookArgs<
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  TData extends TypeWithID = any,
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  TValue = any,
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  TSiblingData = any,
> = {
  currentDepth?: number

  depth?: number

  draft?: boolean

  fallbackLocale?: TypedFallbackLocale
  fieldPromises?: Promise<void>[]

  /** Boolean to denote if this hook is running against finding one, or finding many within the afterRead hook. */
  findMany?: boolean

  flattenLocales?: boolean

  locale?: string

  /** A string relating to which operation the field type is currently executing within. */
  operation?: 'create' | 'delete' | 'read' | 'update'

  overrideAccess?: boolean

  populate?: PopulateType

  populationPromises?: Promise<void>[]
  showHiddenFields?: boolean
  triggerAccessControl?: boolean
  triggerHooks?: boolean
}

export type AfterChangeRichTextHookArgs<
  TData extends TypeWithID = any,
  TValue = any,
  TSiblingData = any,
> = {
  /** A string relating to which operation the field type is currently executing within. */
  operation: 'create' | 'update'
  /** The document before changes were applied. */
  previousDoc?: TData
  /** The sibling data of the document before changes being applied. */
  previousSiblingDoc?: TSiblingData
  /** The previous value of the field, before changes */
  previousValue?: TValue
}

export type BeforeValidateRichTextHookArgs<
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  TData extends TypeWithID = any,
  TValue = any,
  TSiblingData = any,
> = {
  /** A string relating to which operation the field type is currently executing within. */
  operation: BeforeValidateOperation
  overrideAccess?: boolean
  /** The sibling data of the document before changes being applied. */
  previousSiblingDoc?: TSiblingData
  /** The previous value of the field, before changes */
  previousValue?: TValue
}

export type BeforeChangeRichTextHookArgs<
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  TData extends TypeWithID = any,
  TValue = any,
  TSiblingData = any,
> = {
  /**
   * The original data with locales (not modified by any hooks). Only available in `beforeChange` and `beforeDuplicate` field hooks.
   */
  docWithLocales?: JsonObject

  duplicate?: boolean

  errors?: ValidationFieldError[]
  /**
   * Built up field label
   *
   * @example "Group Field > Tab Field > Rich Text Field"
   */
  fieldLabelPath: string
  /** The owning document ID, when available. */
  id?: number | string
  /** Only available in `beforeChange` field hooks */
  mergeLocaleActions?: (() => Promise<void> | void)[]
  /** A string relating to which operation the field type is currently executing within. */
  operation?: FieldOperation
  overrideAccess: boolean
  /** The sibling data of the document before changes being applied. */
  previousSiblingDoc?: TSiblingData
  /** The previous value of the field, before changes */
  previousValue?: TValue
  /**
   * The original siblingData with locales (not modified by any hooks).
   */
  siblingDocWithLocales?: JsonObject
  skipValidation?: boolean
}

export type BaseRichTextHookArgs<
  TData extends TypeWithID = any,
  TValue = any,
  TSiblingData = any,
> = {
  /** The collection which the field belongs to. If the field belongs to a global, this will be null. */
  collection: null | SanitizedCollectionConfig
  context: RequestContext
  /** The data passed to update the document within create and update operations, and the full document itself in the afterRead hook. */
  data?: Partial<TData>
  /** For write hooks, whether this operation saves a draft version. */
  draft?: boolean
  /** The field which the hook is running against. */
  field: FieldAffectingData
  /** The global which the field belongs to. If the field belongs to a collection, this will be null. */
  global: null | SanitizedGlobalConfig
  indexPath: number[]
  merge?: MergeInfo
  /** The full original document in `update` operations. In the `afterChange` hook, this is the resulting document of the operation. */
  originalDoc?: TData
  parentIsLocalized: boolean
  /**
   * The path of the field, e.g. ["group", "myArray", 1, "textField"]. The path is the schemaPath but with indexes and would be used in the context of field data, not field schemas.
   */
  path: (number | string)[]
  /** The Express request object. It is mocked for Local API operations. */
  req: PayloadRequest
  /**
   * The schemaPath of the field, e.g. ["group", "myArray", "textField"]. The schemaPath is the path but without indexes and would be used in the context of field schemas, not field data.
   */
  schemaPath: string[]
  /** The sibling data passed to a field that the hook is running against. */
  siblingData: Partial<TSiblingData>
  /** The value of the field. */
  value?: TValue
}

export type AfterReadRichTextHook<
  TData extends TypeWithID = any,
  TValue = any,
  TSiblingData = any,
> = (
  args: AfterReadRichTextHookArgs<TData, TValue, TSiblingData> &
    BaseRichTextHookArgs<TData, TValue, TSiblingData>,
) => Promise<TValue> | TValue

export type AfterChangeRichTextHook<
  TData extends TypeWithID = any,
  TValue = any,
  TSiblingData = any,
> = (
  args: AfterChangeRichTextHookArgs<TData, TValue, TSiblingData> &
    BaseRichTextHookArgs<TData, TValue, TSiblingData>,
) => Promise<TValue> | TValue

export type BeforeChangeRichTextHook<
  TData extends TypeWithID = any,
  TValue = any,
  TSiblingData = any,
> = (
  args: BaseRichTextHookArgs<TData, TValue, TSiblingData> &
    BeforeChangeRichTextHookArgs<TData, TValue, TSiblingData>,
) => Promise<TValue> | TValue

export type BeforeValidateRichTextHook<
  TData extends TypeWithID = any,
  TValue = any,
  TSiblingData = any,
> = (
  args: BaseRichTextHookArgs<TData, TValue, TSiblingData> &
    BeforeValidateRichTextHookArgs<TData, TValue, TSiblingData>,
) => Promise<TValue> | TValue

export type RichTextHooks = {
  afterChange?: AfterChangeRichTextHook[]
  afterRead?: AfterReadRichTextHook[]
  beforeChange?: BeforeChangeRichTextHook[]
  beforeValidate?: BeforeValidateRichTextHook[]
}

type ReadStoredSubFields<Value> = (args: {
  req: PayloadRequest
  value: Value
}) => Iterable<{ data: JsonObject; fields: Field[]; id?: number | string }>

type RichTextAdapterBase<
  Value extends object = object,
  AdapterProps = any,
  ExtraFieldProperties = {},
> = {
  /** Convert between stored editor data and Markdown using the editor's configured features. */
  converters?: {
    fromMarkdown?: (args: { markdown: string }) => Value
    toMarkdown?: (args: { data: Value }) => string
  }
  /**
   * Provide a function that can be used to add items to the import map. This is useful for
   * making modules available to the client.
   */
  generateImportMap?: ImportMapGenerators[0]
  /**
   * Provide a function that can be used to add items to the schema map. This is useful for
   * richtext sub-fields the server needs to "know" about in order to do things like calculate form state.
   *
   * This function is run within `buildFieldSchemaMap`.
   */
  generateSchemaMap?: (args: {
    config: SanitizedConfig
    field: RichTextField
    i18n: I18n<any, any>
    schemaMap: FieldSchemaMap
    schemaPath: string
  }) => FieldSchemaMap
  /**
   * Reads candidate containers from the editor's serialized data independently of its validation
   * reader. Locale projection replaces only objects present in the serialized value.
   */
  getStoredSubFieldContainers?: ReadStoredSubFields<Value>
  /** Reads stored node fields for validation. Treat the value and yielded data as read-only. */
  getStoredSubFields?: ReadStoredSubFields<Value>
  /** Lists the possible stored node field schemas without reading a document. */
  getSubFieldSchemas?: () => Iterable<Field[]>
  /**
   * Like an afterRead hook, but runs only for the GraphQL resolver. For populating data, this should be used, as afterRead hooks do not have a depth in graphQL.
   *
   * To populate stuff / resolve field hooks, mutate the incoming populationPromises or fieldPromises array. They will then be awaited in the correct order within payload itself.
   * @param data
   */
  graphQLPopulationPromises?: (data: {
    context: RequestContext
    currentDepth?: number
    depth: number
    draft: boolean
    field: RichTextField<Value, AdapterProps, ExtraFieldProperties>
    fieldPromises: Promise<void>[]
    findMany: boolean
    flattenLocales: boolean
    overrideAccess?: boolean
    parentIsLocalized: boolean
    populateArg?: PopulateType
    populationPromises: Promise<void>[]
    req: PayloadRequest
    showHiddenFields: boolean
    siblingDoc: JsonObject
  }) => void
  hooks?: RichTextHooks
  /**
   * Return the JSON schema for the field value. The JSON schema is read by
   * `json-schema-to-typescript` which is used to generate types for this richtext field
   * payload-types.ts)
   */
  jsonSchema?: (
    args: {
      field: RichTextField<Value, AdapterProps, ExtraFieldProperties>
      isRequired: boolean
    } & Pick<
      FieldsToJSONSchemaArgs,
      | 'collectionIDFieldTypes'
      | 'config'
      | 'i18n'
      | 'interfaceNameDefinitions'
      | 'schemaPurpose'
      | 'typeStringDefinitions'
      | 'variant'
    >,
  ) => JSONSchema4
  /** Editors configured for specific uses, initialized independently from this editor. */
  presets?: {
    /**
     * Editor to use for LLM instructions collection, with both Markdown converters.
     * This provider should select its own features without inheriting unrestricted root features.
     */
    llmInstructions?: MarkdownRichTextAdapterProvider<Value, AdapterProps, ExtraFieldProperties>
  }
  /**
   * Provide validation function for the richText field. This function is run the same way
   * as other field validation functions.
   */
  validate: Validate<
    Value,
    Value,
    unknown,
    RichTextField<Value, AdapterProps, ExtraFieldProperties>
  >
}

export type RichTextAdapter<
  Value extends object = any,
  AdapterProps = any,
  ExtraFieldProperties = any,
> = {
  /**
   * Component that will be displayed in the list view. Can be typed as
   * `DefaultCellComponentProps` or `DefaultServerCellComponentProps`.
   */
  CellComponent: PayloadComponent<never>
  /**
   * Component that will be displayed in the version diff view.
   * If not provided, richtext content will be diffed as JSON.
   */
  DiffComponent?: PayloadComponent<
    FieldDiffServerProps<RichTextField, RichTextFieldClient>,
    FieldDiffClientProps<RichTextFieldClient>
  >
  /**
   * Component that will be displayed in the edit view.
   */
  FieldComponent: PayloadComponent<RichTextFieldServerProps, RichTextFieldClientProps>
} & RichTextAdapterBase<Value, AdapterProps, ExtraFieldProperties>

export type RichTextAdapterProvider<
  Value extends object = object,
  AdapterProps = any,
  ExtraFieldProperties = {},
> = ({
  config,
  isRoot,
  parentIsLocalized,
}: {
  config: SanitizedConfig
  /**
   * Whether or not this is the root richText editor, defined in the top-level `editor` property
   * of the Payload Config.
   *
   * @default false
   */
  isRoot?: boolean
  parentIsLocalized: boolean
}) => RichTextAdapter<Value, AdapterProps, ExtraFieldProperties>

/** A rich-text adapter that supports conversion to and from Markdown. */
export type MarkdownRichTextAdapter<
  Value extends object = any,
  AdapterProps = any,
  ExtraFieldProperties = any,
> = {
  converters: Required<
    NonNullable<RichTextAdapter<Value, AdapterProps, ExtraFieldProperties>['converters']>
  >
} & RichTextAdapter<Value, AdapterProps, ExtraFieldProperties>

export type MarkdownRichTextAdapterProvider<
  Value extends object = object,
  AdapterProps = any,
  ExtraFieldProperties = {},
> = (
  args: Parameters<RichTextAdapterProvider<Value, AdapterProps, ExtraFieldProperties>>[0],
) => MarkdownRichTextAdapter<Value, AdapterProps, ExtraFieldProperties>
