import type { I18n, TFunction } from '@payloadcms/translations'
import type DataLoader from 'dataloader'
import type { OptionalKeys, RequiredKeys } from 'ts-essentials'
import type { URL } from 'url'

import type { ServerAdapter } from '../admin/adapters/server.js'
import type {
  DataFromCollectionSlug,
  QueryDraftDataFromCollectionSlug,
  TypeWithID,
  TypeWithTimestamps,
} from '../collections/config/types.js'
import type payload from '../index.js'
import type {
  AuthenticatedUser,
  CollectionSlug,
  DataFromGlobalSlug,
  GlobalSlug,
  Payload,
  RequestContext,
  TypedCollectionJoins,
  TypedCollectionSelect,
  TypedFallbackLocale,
  TypedLocale,
} from '../index.js'
import type { File } from '../uploads/types.js'
import type { HasManyRelationshipOperator, Operator } from './constants.js'
export type { TypeWithID } from '../collections/config/types.js'
export type { Payload } from '../index.js'

export interface PayloadRequestAPI {
  GraphQL: true
  local: true
  REST: true
}

export type CustomPayloadRequestProperties = {
  /**
   * The active content branch, or `'main'`.
   *
   * Local API operations inherit the supplied request's branch unless an explicit
   * `branch` argument overrides it. With no branch context, resolution falls back
   * to the `branch` query param, then `'main'`.
   *
   * Pass `branch: 'main'` to explicitly target main. `branch: false` bypasses
   * branch filtering and identity projection rather than selecting main.
   *
   * Available inside access control functions, so a collection can allow on a
   * branch what it denies on main.
   */
  branch?: string
  context: RequestContext
  /** The locale that should be used for a field when it is not translated to the requested locale */
  fallbackLocale?: TypedFallbackLocale
  /**
   * Set by Payload only while running a collection's `read` access function for a
   * dynamic file transformation request. Restored to its prior value immediately
   * after that access check completes; never set for ordinary reads.
   */
  fileTransform?: true
  i18n: I18n
  /**
   * The requested locale if specified
   * Only available for localized collections
   *
   * Suppressing warning below as it is a valid use case - won't be an issue if generated types exist
   */
  // eslint-disable-next-line @typescript-eslint/no-redundant-type-constituents
  locale?: 'all' | TypedLocale
  /** The internal operation scope for this request. */
  operation?: 'validate' | Operation
  /**
   * The payload object
   */
  payload: typeof payload
  /**
   * The context in which the request is being made
   */
  payloadAPI: keyof PayloadRequestAPI
  /** Optimized document loader */
  payloadDataLoader: {
    /**
     * Wraps `payload.find` with a cache to deduplicate requests
     * @experimental This is may be replaced by a more robust cache strategy in future versions
     * By calling this method with the same arguments many times in one request, it will only be handled one time
     * const result = await req.payloadDataLoader.find({
     *  collection,
     *  req,
     *  where: findWhere,
     * })
     */
    find: Payload['find']
  } & DataLoader<string, TypeWithID>
  /** Resized versions of the image that was uploaded during this request */
  payloadUploadSizes?: Record<string, Buffer>
  /** Query params on the request */
  query: Record<string, unknown>
  /** Any response headers that are required to be set when a response is sent */
  responseHeaders?: Headers
  /** The route parameters
   * @example
   * /:collection/:id -> /posts/123
   * { collection: 'posts', id: '123' }
   */
  routeParams?: Record<string, unknown>
  /**
   * Framework abstraction for server-only navigation, cookies, and headers APIs.
   * Populated by the framework adapter (e.g. `@payloadcms/next`). Plugins that
   * have access to `req` should call methods here (`req.server.unauthorized()`,
   * `req.server.redirect(...)`) instead of importing from `next/navigation` or
   * `next/headers` directly. Optional because non-framework contexts (jobs,
   * scripts, tests) construct requests without a server adapter.
   */
  server?: ServerAdapter
  /** Translate function - duplicate of i18n.t */
  t: TFunction
  /**
   * Identifier for the database transaction for interactions in a single, all-or-nothing operation.
   * Can also be used to ensure consistency when multiple operations try to create a transaction concurrently on the same request.
   */
  transactionID?: number | Promise<number | string> | string
  /** The signed-in user */
  user: AuthenticatedUser | null
} & Pick<
  URL,
  'hash' | 'host' | 'href' | 'origin' | 'pathname' | 'port' | 'protocol' | 'search' | 'searchParams'
>
type PayloadRequestData = {
  /**
   * Data from the request body
   *
   * Within Payload operations, i.e. hooks, data will be there
   * BUT in custom endpoints it will not be, you will need to
   * use either:
   *  1. `const data = await req.json()`
   *
   *  2. import { addDataAndFileToRequest } from 'payload'
   *    `await addDataAndFileToRequest(req)`
   *
   * You should not expect this object to be the document data. It is the request data.
   * */
  data?: JsonObject
  /** The file on the request, same rules apply as the `data` property */
  file?: {
    uploadReference?: unknown
  } & File
  /** All files from multipart form data, keyed by field name */
  files?: Record<string, File | File[]>
}
export interface PayloadRequest
  extends CustomPayloadRequestProperties, Partial<Request>, PayloadRequestData {
  headers: Request['headers']
  /** The active Payload operation. */
  operation?: Operation
}

export type { HasManyRelationshipOperator, Operator }

// Makes it so things like passing new Date() will error
export type JsonValue = JsonArray | JsonObject | unknown //Date | JsonArray | JsonObject | boolean | null | number | string // TODO: Evaluate proper, strong type for this

export type JsonArray = Array<JsonValue>

export interface JsonObject {
  [key: string]: any
}

export type WhereField = {
  // any json-serializable value, including a nested query for supported relationship operators
  [key in Operator]?: JsonValue
}

export type Where = {
  [key: string]: Where[] | WhereField
  // @ts-expect-error - vestiges of when tsconfig was not strict. Feel free to improve
  and?: Where[]
  // @ts-expect-error - vestiges of when tsconfig was not strict. Feel free to improve
  or?: Where[]
}

export type Sort = Array<string> | string

type SerializableValue = boolean | number | object | string
export type DefaultValue =
  | ((args: {
      locale?: TypedLocale
      req: PayloadRequest
      user: PayloadRequest['user']
    }) => Promise<SerializableValue> | SerializableValue)
  | SerializableValue

/**
 * Applies pagination for join fields for including collection relationships
 */
export type JoinQuery<TSlug extends CollectionSlug = string> =
  TypedCollectionJoins[TSlug] extends Record<string, string>
    ?
        | false
        | Partial<{
            [K in keyof TypedCollectionJoins[TSlug]]:
              | {
                  count?: boolean
                  limit?: number
                  page?: number
                  sort?: string
                  where?: Where
                }
              | false
          }>
    : never

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Document = any

/**
 * Operations exposed to access control and request lifecycle functions.
 *
 * On-demand validation uses the first-class `validate` value rather than substituting `create`
 * or `update`.
 */
export type Operation = 'create' | 'delete' | 'read' | 'update' | 'validate'
export type FieldOperation = Exclude<Operation, 'delete'>
export type BeforeValidateOperation = Extract<FieldOperation, 'create' | 'update' | 'validate'>
export type VersionOperations = 'readVersions'
export type AuthOperations = 'unlock'
export type AllOperations = AuthOperations | Operation | VersionOperations

export function docHasTimestamps(doc: any): doc is TypeWithTimestamps {
  return doc?.createdAt && doc?.updatedAt
}

export type IfAny<T, Y, N> = 0 extends 1 & T ? Y : N // This is a commonly used trick to detect 'any'
export type IsAny<T> = IfAny<T, true, false>
export type ReplaceAny<T, DefaultType> = IsAny<T> extends true ? DefaultType : T

export type SelectIncludeType = {
  [k: string]: SelectIncludeType | true
}

export type SelectExcludeType = {
  [k: string]: false | SelectExcludeType
}

export type SelectMode = 'exclude' | 'include'

export type SelectType = SelectExcludeType | SelectIncludeType

/**
 * Operations that invoke an entity-level `select` function.
 *
 * Narrower than `HookOperationType`: `select` runs only for read- and
 * write-path operations that materialize a document (`create`, `delete`,
 * `read`, `restoreVersion`, `update`). Operations like `autosave`, `count`,
 * `countVersions`, `forgotPassword`, `login`, `readDistinct`, `refresh`, and
 * `resetPassword` do not invoke `select` and are intentionally excluded.
 */
export type SelectFnOperation = 'create' | 'delete' | 'read' | 'restoreVersion' | 'update'

export type SelectFnArgs = {
  operation: SelectFnOperation
  req: PayloadRequest
  /** The caller's `select` arg, or `undefined` if not provided. */
  select?: SelectType
}

export type SelectFn<TSelect extends SelectType = SelectType> = (
  args: SelectFnArgs,
) => TSelect | undefined

/**
 * Shared shape for the entity-level `select` config used by Collections and Globals.
 * The JSDoc on the `select` property is the single source of truth — pick from this
 * type when defining the config:
 *
 *   & Pick<WithSelectFn<...>, 'select'>
 */
export type WithSelectFn<TSelect extends SelectType = SelectType> = {
  /**
   * Entity-level Select API configuration.
   *
   * A function that receives the current request context (`operation`, `req`,
   * the caller's `select`) and returns the final `select` to apply, replacing
   * the caller's. Return `undefined` to leave the caller's `select` unchanged.
   *
   * Useful to dynamically modify the caller's selection based on the request context:
   *  - Forcing a field to be populated for reference within hooks / access control.
   *  - Differentiating between API requests and admin panel requests, to optimize
   *    the amount of data being queried in each case.
   *
   * Note: per-document data is not available — this runs before the read.
   *
   * @see https://payloadcms.com/docs/queries/select
   */
  select?: SelectFn<TSelect>
}

export type WithGenerateFrontendURL<TGenerateFrontendURL> = {
  /**
   * Returns the frontend URL of a document or global. Payload uses it for rich text links, previews
   * and plugins, and you can call it yourself with the `generateFrontendURL` utility.
   *
   * Return a path such as `/posts/hello` when the frontend shares a domain with Payload, or a full URL
   * such as `https://my-website.com/posts/hello` when it doesn't. Where Payload needs a full URL, it
   * resolves paths against `serverURL`, or the origin of the request when `serverURL` isn't set and the
   * origin is listed in `cors` or `csrf`.
   *
   * Return `null` or `undefined` when there is no frontend page.
   * @see https://payloadcms.com/docs/configuration/collections#frontend-url
   */
  generateFrontendURL?: TGenerateFrontendURL
}

export type WithFrontendURL = {
  /**
   * The URL returned by the `generateFrontendURL` of the collection or global, or `null` if there is none.
   * @see https://payloadcms.com/docs/configuration/collections#frontend-url
   */
  frontendURL: null | string
}

export type ApplyDisableErrors<T, DisableErrors = false> = false extends DisableErrors
  ? T
  : null | T

export type TransformDataWithSelect<
  Data extends Record<string, any>,
  Select extends SelectType,
> = Select extends never
  ? Data
  : string extends keyof Select
    ? Data
    : // START Handle types when they aren't generated
      // For example in any package in this repository outside of tests / plugins
      // This stil gives us autocomplete when using include select mode, i.e select: {title :true} returns type {title: any, id: string | number}
      string extends keyof Omit<Data, 'id'>
      ? Select extends SelectIncludeType
        ? {
            [K in Data extends TypeWithID ? 'id' | keyof Select : keyof Select]: K extends 'id'
              ? number | string
              : unknown
          }
        : Data
      : // END Handle types when they aren't generated
        // Handle include mode
        Select extends SelectIncludeType
        ? {
            [
              K in keyof Data as K extends keyof Select
                ? Select[K] extends object | true
                  ? K
                  : never
                : // select 'id' always
                  K extends 'id'
                  ? K
                  : never
            ]: Data[K]
          }
        : // Handle exclude mode
          {
            [
              K in keyof Data as K extends keyof Select
                ? Select[K] extends object | undefined
                  ? K
                  : never
                : K
            ]: Data[K]
          }

export type TransformCollectionWithSelect<
  TSlug extends CollectionSlug,
  TSelect extends SelectType,
> = TSelect extends SelectType
  ? TransformDataWithSelect<DataFromCollectionSlug<TSlug>, TSelect>
  : DataFromCollectionSlug<TSlug>

export type DraftTransformCollectionWithSelect<
  TSlug extends CollectionSlug,
  TSelect extends SelectType,
> = TSelect extends SelectType
  ? TransformDataWithSelect<QueryDraftDataFromCollectionSlug<TSlug>, TSelect>
  : QueryDraftDataFromCollectionSlug<TSlug>

export type TransformGlobalWithSelect<
  TSlug extends GlobalSlug,
  TSelect extends SelectType,
> = TSelect extends SelectType
  ? TransformDataWithSelect<DataFromGlobalSlug<TSlug>, TSelect>
  : DataFromGlobalSlug<TSlug>

export type PopulateType = Partial<TypedCollectionSelect>

export type { SharedLocalAPIOptions } from './operations.js'

export type ResolvedFilterOptions = { [collection: string]: Where }

export type PickPreserveOptional<T, K extends keyof T> = Partial<
  Pick<T, Extract<K, OptionalKeys<T>>>
> &
  Pick<T, Extract<K, RequiredKeys<T>>>

export type MaybePromise<T> = Promise<T> | T
