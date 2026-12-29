/* eslint-disable @typescript-eslint/no-explicit-any */
import type { GraphQLNonNull, GraphQLObjectType } from 'graphql'
import type { IsAny } from 'ts-essentials'

import type {
  Access,
  Endpoint,
  EntityDescription,
  GeneratePreviewURL,
  LabelFunction,
  LivePreviewConfig,
  MetaConfig,
  SharedAdminComponents,
  StaticLabel,
} from '../../config/types.js'
import type { DBIdentifierName } from '../../database/types.js'
import type { Authorship, SanitizedAuthorship } from '../../fields/baseFields/authorship/types.js'
import type { Field, FlattenedField } from '../../fields/config/types.js'
import type {
  GeneratedTypes,
  GlobalAdminCustom,
  GlobalCustom,
  GlobalSlug,
  MergeInfo,
  RequestContext,
  TypedGlobal,
  TypedGlobalSelect,
} from '../../index.js'
import type {
  FieldOperation,
  PayloadRequest,
  SelectIncludeType,
  Where,
  WithGenerateFrontendURL,
  WithSelectFn,
} from '../../types/index.js'
import type { IncomingGlobalVersions, SanitizedGlobalVersions } from '../../versions/types.js'

export type DataFromGlobalSlug<TSlug extends GlobalSlug> = TypedGlobal[TSlug]

export type SelectFromGlobalSlug<TSlug extends GlobalSlug> = TypedGlobalSelect[TSlug]

export type GenerateGlobalFrontendURL<TSlug extends GlobalSlug = any> = (args: {
  /** Partial because previews pass the unsaved form state. */
  doc: IsAny<TSlug> extends true ? any : Partial<DataFromGlobalSlug<TSlug>>
  global: SanitizedGlobalConfig
  req: PayloadRequest
}) => null | Promise<null | string | undefined> | string | undefined

export type GlobalAccess<TData = any> = {
  read?: Access<TData>
  readVersions?: Access<TData>
  update?: Access<TData>
  /**
   * Controls on-demand validation for this global.
   * Falls back to `update` access when omitted.
   * The access function receives `req.operation === 'validate'`.
   * @see https://payloadcms.com/docs/validation/overview#access-control-and-hooks
   */
  validate?: Access<TData>
}

/**
 * Global slugs that do not have drafts enabled.
 * Detects globals without drafts by checking for the absence of the `_status` field.
 */
export type GlobalsWithoutDrafts = {
  [TSlug in GlobalSlug]: DataFromGlobalSlug<TSlug> extends { _status?: any } ? never : TSlug
}[GlobalSlug]

/**
 * Conditionally allows or forbids the `draft` property based on global configuration.
 * When `strictDraftTypes` is enabled, the `draft` property is forbidden on globals without drafts.
 */
export type DraftFlagFromGlobalSlug<TSlug extends GlobalSlug> = GeneratedTypes extends {
  strictDraftTypes: true
}
  ? TSlug extends GlobalsWithoutDrafts
    ? {
        /**
         * The `draft` property is not allowed because this global does not have `versions.drafts` enabled.
         */
        draft?: never
      }
    : {
        /**
         * Whether the global should be queried from the versions table/collection or not. [More](https://payloadcms.com/docs/versions/drafts#draft-api)
         */
        draft?: boolean
      }
  : {
      /**
       * Whether the global should be queried from the versions table/collection or not. [More](https://payloadcms.com/docs/versions/drafts#draft-api)
       */
      draft?: boolean
    }

type GlobalChangeOperation = Extract<FieldOperation, 'update' | 'validate'>

export type BeforeValidateHook = (args: {
  context: RequestContext
  data?: any
  /** Whether this operation saves a draft version. Undefined for validation-only operations. */
  draft?: boolean
  /** The global which this hook is being run on */
  global: SanitizedGlobalConfig
  /** Source of this write when applying a branch change to main. */
  merge?: MergeInfo
  /** Hook operation being performed. */
  operation: GlobalChangeOperation
  originalDoc?: any
  /**
   * Whether access control is being overridden for this operation
   */
  overrideAccess?: boolean
  req: PayloadRequest
}) => any

export type BeforeChangeHook = (args: {
  context: RequestContext
  data: any
  /** Whether this operation saves a draft version. Undefined for validation-only operations. */
  draft?: boolean
  /** The global which this hook is being run on */
  global: SanitizedGlobalConfig
  /** Source of this write when applying a branch change to main. */
  merge?: MergeInfo
  /** Hook operation being performed. */
  operation: GlobalChangeOperation
  originalDoc?: any
  /**
   * Whether access control is being overridden for this operation
   */
  overrideAccess?: boolean
  /** Whether document locks are bypassed for this operation. */
  overrideLock?: boolean
  req: PayloadRequest
}) => any

export type AfterChangeHook = (args: {
  context: RequestContext
  data: any
  doc: any
  /** Whether this operation saved a draft version. */
  draft?: boolean
  /** The global which this hook is being run on */
  global: SanitizedGlobalConfig
  /** Source of this write when applying a branch change to main. */
  merge?: MergeInfo
  /** Hook operation being performed. */
  operation: 'update'
  /**
   * Whether access control is being overridden for this operation
   */
  overrideAccess?: boolean
  previousDoc: any
  req: PayloadRequest
}) => any

export type BeforeReadHook = (args: {
  context: RequestContext
  doc: any
  /** The global which this hook is being run on */
  global: SanitizedGlobalConfig
  /**
   * Whether access control is being overridden for this operation
   */
  overrideAccess?: boolean
  req: PayloadRequest
}) => any

export type AfterReadHook = (args: {
  context: RequestContext
  doc: any
  findMany?: boolean
  /** The global which this hook is being run on */
  global: SanitizedGlobalConfig
  /**
   * Whether access control is being overridden for this operation
   */
  overrideAccess?: boolean
  query?: Where
  req: PayloadRequest
}) => any

export type HookOperationType = 'countVersions' | 'read' | 'restoreVersion' | 'update'

export type BeforeOperationHook = (args: {
  args?: any
  context: RequestContext
  /**
   * The Global which this hook is being run on
   * */
  global: SanitizedGlobalConfig
  /** Source of this write when applying a branch change to main. */
  merge?: MergeInfo
  /**
   * Hook operation being performed
   */
  operation: HookOperationType
  /**
   * Whether access control is being overridden for this operation
   */
  overrideAccess?: boolean
  req: PayloadRequest
}) => any

export type GlobalAdminOptions = {
  /**
   * Custom admin components
   */
  components?: SharedAdminComponents
  /** Extension point to add your custom data. Available in server and client. */
  custom?: GlobalAdminCustom
  /**
   * Custom description for collection
   */
  description?: EntityDescription
  /**
   * Specify a navigational group for globals in the admin sidebar.
   * - Provide a string to place the entity in a custom group.
   * - Provide a record to define localized group names.
   * - Set to `false` to exclude the global from the sidebar, command palette, and dashboard collection cards.
   * This does not disable routes or change access control.
   */
  group?: false | Record<string, string> | string
  /**
   * Exclude the global from the admin nav and routes
   */
  hidden?: ((args: { user: PayloadRequest['user'] }) => boolean) | boolean
  /**
   * Live preview options
   */
  livePreview?: LivePreviewConfig
  meta?: MetaConfig
  /**
   * Function to generate custom preview URL
   */
  preview?: GeneratePreviewURL
}

type GlobalHooks = {
  afterChange?: AfterChangeHook[]
  afterRead?: AfterReadHook[]
  beforeChange?: BeforeChangeHook[]
  beforeOperation?: BeforeOperationHook[]
  beforeRead?: BeforeReadHook[]
  beforeValidate?: BeforeValidateHook[]
}

export type GlobalConfig<TSlug extends GlobalSlug = any> = {
  /**
   * Do not set this property manually. This is set to true during sanitization, to avoid
   * sanitizing the same global multiple times.
   */
  _sanitized?: boolean
  access?: GlobalAccess
  admin?: GlobalAdminOptions
  /**
   * Automatically track the user that created and last updated this global via
   * polymorphic `createdBy` / `updatedBy` relationship fields to your auth collections.
   *
   * Use `true` (default) to enable both, `false` to disable both, or an object to
   * toggle each field independently, e.g. `{ updatedBy: false }`.
   *
   * @default true
   */
  authorship?: Authorship | boolean
  /**
   * Opt this global into or out of content branching. Defaults to the root
   * `branching` setting.
   */
  branching?: boolean
  /** Extension point to add your custom data. Server only. */
  custom?: GlobalCustom
  /**
   * Customize the SQL table name
   */
  dbName?: DBIdentifierName
  endpoints?: false | Omit<Endpoint, 'root'>[]
  fields: Field[]
  graphQL?:
    | {
        disableMutations?: true
        disableQueries?: true
        name?: string
      }
    | false
  hooks?: GlobalHooks
  label?: LabelFunction | StaticLabel
  /** Read-only Markdown instructions included in this global's MCP and CLI schema responses. */
  llmInstructions?: string
  /**
   * Enables / Disables the ability to lock documents while editing
   * @default true
   */
  lockDocuments?:
    | {
        duration: number
      }
    | false
  slug: string
  /**
   * Options used in typescript generation
   */
  typescript?: {
    /**
     * Typescript generation name given to the interface type
     */
    interface?: string
  }
  versions?: boolean | IncomingGlobalVersions
} & Pick<
  WithSelectFn<
    IsAny<SelectFromGlobalSlug<TSlug>> extends true
      ? SelectIncludeType
      : SelectFromGlobalSlug<TSlug>
  >,
  'select'
> &
  WithGenerateFrontendURL<GenerateGlobalFrontendURL<TSlug>>

export interface SanitizedGlobalConfig
  extends
    Omit<
      GlobalConfig,
      | '_sanitized'
      | 'access'
      | 'admin'
      | 'authorship'
      | 'custom'
      | 'endpoints'
      | 'hooks'
      | 'label'
      | 'slug'
      | 'versions'
    >,
    Required<Pick<GlobalConfig, 'admin' | 'custom' | 'label'>> {
  _sanitized: true
  access: Required<Pick<GlobalAccess, 'read' | 'readVersions' | 'update' | 'validate'>>
  authorship: SanitizedAuthorship
  endpoints: Endpoint[] | false
  /**
   * Fields in the database schema structure
   * Rows / collapsible / tabs w/o name `fields` merged to top, UIs are excluded
   */
  flattenedFields: FlattenedField[]
  /** Includes translations inside referenced blocks. */
  hasLocalizedFields: boolean
  hooks: Required<GlobalHooks>
  slug: GlobalSlug
  versions?: SanitizedGlobalVersions
}

export type Globals = {
  config: SanitizedGlobalConfig[]
  graphQL?:
    | {
        [slug: string]: {
          mutationInputType: GraphQLNonNull<any>
          type: GraphQLObjectType
          versionType?: GraphQLObjectType
        }
      }
    | false
}
