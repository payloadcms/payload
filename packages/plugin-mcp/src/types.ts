import type {
  CallToolResult,
  ContentBlock,
  Implementation,
  JsonSchemaType,
  McpServerOptions,
  ResourceTemplate,
  ServerContext,
  StandardSchemaWithJSON,
  ToolAnnotations,
} from '@modelcontextprotocol/server'
import type {
  AuthCollectionSlug,
  CollectionSlug,
  GlobalSlug,
  MaybePromise,
  PayloadRequest,
  SanitizedPermissions,
} from 'payload'

import type { GetAuthorizedMCPArgs } from './endpoint/access.js'
import type {
  MCPCollectionAuthToolName,
  MCPCollectionBuiltinName,
  MCPGlobalBuiltinName,
} from './mcp/builtinTools.js'

export type { MCPCollectionAuthToolName, MCPCollectionBuiltinName, MCPGlobalBuiltinName }

/** Re-exported from `@modelcontextprotocol/server` — common MCP types used in plugin config. */
export type { JsonSchemaType, StandardSchemaWithJSON, ToolAnnotations }

/**
 * What a tool's `input` or `output` (or a prompt's `argsSchema`) can be — either a raw
 * JSON Schema 2020-12 literal, or a Standard Schema instance (Zod, Valibot, …).
 * Raw schemas may omit `$schema`; when present it must declare the 2020-12 dialect.
 */
export type ToolInputSchema = JsonSchemaType | StandardSchemaWithJSON

export type MCPToolResponse = {
  content: ContentBlock[]
  /**
   * If available, return the document fetched within the
   * mcp tool. This is threaded as an additional argument to
   * overrideResponse functions and stripped before going on the wire.
   */
  doc?: Record<string, unknown>
} & Pick<CallToolResult, '_meta' | 'isError' | 'structuredContent'>

export type MCPResponseOverride = (
  response: MCPToolResponse,
  doc: Record<string, unknown>,
  req: PayloadRequest,
) => MCPToolResponse

export type MCPAfterToolCallHook = (args: {
  input: unknown
  req: PayloadRequest
  response: MCPToolResponse
  toolName: string
}) => MaybePromise<MCPToolResponse>

/**
 * The handler's `input` type. A specific Standard Schema (Zod, Valibot, …) gets
 * its inferred output; anything else falls back to `Record<string, unknown>`.
 */
export type TypedInput<TSchema> = TSchema extends StandardSchemaWithJSON
  ? StandardSchemaWithJSON extends TSchema
    ? Record<string, unknown>
    : StandardSchemaWithJSON.InferOutput<TSchema>
  : Record<string, unknown>

export type MCPAccessArgs = {
  permissions?: SanitizedPermissions
  req: PayloadRequest
}

export type CollectionMCPAccessArgs = {
  slug: CollectionSlug
} & MCPAccessArgs

export type GlobalMCPAccessArgs = {
  slug: GlobalSlug
} & MCPAccessArgs

export type ToolHandlerArgs<TSchema = undefined> = {
  authorizedMCP: AuthorizedMCP
  input: TypedInput<TSchema>
  req: PayloadRequest
  serverContext: ServerContext
}

export type CollectionToolHandlerArgs<TSchema = undefined> = {
  slug: CollectionSlug
} & ToolHandlerArgs<TSchema>

export type GlobalToolHandlerArgs<TSchema = undefined> = {
  slug: GlobalSlug
} & ToolHandlerArgs<TSchema>

export type Tool<TSchema extends ToolInputSchema | undefined = ToolInputSchema | undefined> = {
  /**
   * Runs while authorizing each MCP request, before the tool is advertised or called. Return
   * `false` to make the tool unavailable for that request. This is skipped when `overrideAccess`
   * is enabled.
   */
  access?: (args: MCPAccessArgs) => MaybePromise<boolean>
  annotations?: ToolAnnotations
  description: string
  handler: (args: ToolHandlerArgs<TSchema>) => MaybePromise<MCPToolResponse>
  input?: TSchema
  /**
   * Schema for the handler's `structuredContent`, advertised as the MCP `outputSchema`.
   * Accepts the same values as `input`. `overrideResponse` and `hooks.afterToolCall` must
   * return `structuredContent` that matches it, or the call fails output validation.
   */
  output?: ToolInputSchema
  /**
   * Override the return value of the tool handler
   */
  overrideResponse?: MCPResponseOverride
}

export type CollectionTool<
  TSchema extends ToolInputSchema | undefined = ToolInputSchema | undefined,
> = {
  /**
   * Runs while authorizing each MCP request for this collection. Return `false` to reject calls
   * to this tool for the collection. The shared tool is not advertised when no collections allow
   * it, but can remain advertised when it is available for another collection. This is skipped
   * when `overrideAccess` is enabled.
   */
  access?: (args: CollectionMCPAccessArgs) => MaybePromise<boolean>
  handler: (args: CollectionToolHandlerArgs<TSchema>) => MaybePromise<MCPToolResponse>
  input?: TSchema
} & Pick<Tool, 'annotations' | 'description' | 'output' | 'overrideResponse'>

export type GlobalTool<TSchema extends ToolInputSchema | undefined = ToolInputSchema | undefined> =
  {
    /**
     * Runs while authorizing each MCP request for this global. Return `false` to reject calls to
     * this tool for the global. The shared tool is not advertised when no globals allow it, but
     * can remain advertised when it is available for another global. This is skipped when
     * `overrideAccess` is enabled.
     */
    access?: (args: GlobalMCPAccessArgs) => MaybePromise<boolean>
    handler: (args: GlobalToolHandlerArgs<TSchema>) => MaybePromise<MCPToolResponse>
    input?: TSchema
  } & Pick<Tool, 'annotations' | 'description' | 'output' | 'overrideResponse'>

/**
 * Configures (or disables) a built-in tool without replacing it.
 * `handler?: never` prevents a full `CollectionTool`/`GlobalTool` (which has a
 * required handler) from being silently accepted at a built-in key slot.
 */
export type MCPBuiltInCollectionToolOverride = {
  /**
   * Replaces the built-in tool's access check. Return `false` to make the tool unavailable for
   * this collection. This is skipped when `overrideAccess` is enabled.
   */
  access?: (args: CollectionMCPAccessArgs) => MaybePromise<boolean>
  annotations?: ToolAnnotations
  description?: string
  handler?: never
  overrideResponse?: MCPResponseOverride
}

export type MCPBuiltInGlobalToolOverride = {
  /**
   * Replaces the built-in tool's access check. Return `false` to make the tool unavailable for
   * this global. This is skipped when `overrideAccess` is enabled.
   */
  access?: (args: GlobalMCPAccessArgs) => MaybePromise<boolean>
  annotations?: ToolAnnotations
  description?: string
  handler?: never
  overrideResponse?: MCPResponseOverride
}

/**
 * Value at a custom (non-built-in) tool key. Either the tool itself, or `false`
 * to disable it (useful when one plugin defines a custom tool and another
 * wants to opt out per-collection).
 */
export type MCPTopLevelToolEntry = Tool

export type MCPCollectionToolsMap = {
  [customToolName: string]: boolean | CollectionTool | MCPBuiltInCollectionToolOverride | undefined
} & {
  [K in MCPCollectionBuiltinName]?: false | MCPBuiltInCollectionToolOverride
}

export type MCPAuthCollectionToolsMap = {
  [K in MCPCollectionAuthToolName]?: MCPBuiltInCollectionToolOverride | true
} & MCPCollectionToolsMap

/** Auth-enabled collections get auth-tool name autocomplete; others get CRUD-only. */
export type MCPToolsMapForCollection<Slug extends CollectionSlug> = Slug extends AuthCollectionSlug
  ? MCPAuthCollectionToolsMap
  : MCPCollectionToolsMap

export type MCPGlobalToolsMap = {
  [customToolName: string]: boolean | GlobalTool | MCPBuiltInGlobalToolOverride | undefined
} & {
  [K in MCPGlobalBuiltinName]?: false | MCPBuiltInGlobalToolOverride
}

export type MCPTopLevelToolsMap = Record<string, Tool>

export type PromptHandlerArgs<TSchema = undefined> = {
  input: TypedInput<TSchema>
  req: PayloadRequest
  serverContext: ServerContext
}

export type Prompt<TSchema extends ToolInputSchema = ToolInputSchema> = {
  /**
   * Runs while authorizing each MCP request, before the prompt is advertised or used. Return
   * `false` to make the prompt unavailable for that request. This is skipped when
   * `overrideAccess` is enabled.
   */
  access?: (args: MCPAccessArgs) => MaybePromise<boolean>
  argsSchema: TSchema
  description: string
  handler: (args: PromptHandlerArgs<TSchema>) => MaybePromise<{
    messages: Array<{ content: { text: string; type: 'text' }; role: 'assistant' | 'user' }>
  }>
  title: string
}

export type ResourceHandlerArgs = {
  /** Variables extracted from a `ResourceTemplate` URI. Empty for static-URI resources. */
  params: Record<string, string>
  req: PayloadRequest
  serverContext: ServerContext
  uri: URL
}

export type Resource = {
  /**
   * Runs while authorizing each MCP request, before the resource is advertised or read. Return
   * `false` to make the resource unavailable for that request. This is skipped when
   * `overrideAccess` is enabled.
   */
  access?: (args: MCPAccessArgs) => MaybePromise<boolean>
  description: string
  handler: (args: ResourceHandlerArgs) => MaybePromise<{
    contents: Array<{ text: string; uri: string }>
  }>
  mimeType: string
  title: string
  uri: ResourceTemplate | string
}

export type MCPPluginCollectionConfig<TSlug extends CollectionSlug> = {
  description?: string
  /** Fallback for built-in tools that don't set their own `overrideResponse`. */
  overrideResponse?: MCPResponseOverride
  tools?: MCPToolsMapForCollection<TSlug>
}

export type MCPPluginGlobalConfig = {
  description?: string
  overrideResponse?: MCPResponseOverride
  tools?: MCPGlobalToolsMap
}

/**
 * The user-facing config shape passed to `mcpPlugin({ ... })`. Tools, prompts,
 * resources, and per-collection/global tool maps live in their own nested
 * fields. `sanitizeMCPConfig` flattens those into `items` and applies defaults
 * to produce a `SanitizedMCPPluginConfig` — the form every internal consumer
 * actually works with.
 */
export type MCPPluginConfig = {
  /**
   * Decides who can use MCP at all. Runs on every MCP request once the user is authenticated,
   * before the `access` callbacks of tools, prompts, and resources, and when a user allows an MCP
   * client on the built-in OAuth server's sign-in page. Return `false` to answer MCP requests with
   * `403` and to refuse to sign the client in. This is skipped when `overrideAccess` is enabled.
   * `overrideGetAuthorizedMCP` replaces it on MCP requests.
   *
   * It only applies to MCP, not to Payload's REST or GraphQL APIs, so it doesn't replace access
   * control on collections and globals.
   *
   * @default no check, so tools, prompts, and resources decide on their own
   */
  access?: (args: MCPAccessArgs) => MaybePromise<boolean>
  collections?: {
    [Slug in CollectionSlug]?: MCPPluginCollectionConfig<Slug>
  }
  /** Skip MCP endpoint registration. */
  disabled?: boolean
  globals?: {
    [Slug in GlobalSlug]?: MCPPluginGlobalConfig
  }
  hooks?: {
    /** Transform a tool response after its handler returns */
    afterToolCall?: MCPAfterToolCallHook[]
  }
  mcp?: {
    /**
     * Largest HTTP request body, in bytes, that the MCP endpoint accepts. Larger requests
     * are answered with `413`. Base64 file uploads count toward this limit.
     *
     * @default 4194304 (4 MiB, the MCP SDK default)
     */
    maxRequestBodySize?: number
    serverOptions?: MCPServerOptions
    verboseLogs?: boolean
  }
  /**
   * How MCP clients sign in. MCP requests without an authenticated user get a `401` that points
   * to the protected resource metadata (RFC 9728). Set to `false` to only accept API keys and
   * anonymous requests.
   *
   * @default { type: 'builtin' }
   */
  oauth?: false | MCPOAuthConfig
  /**
   * Replace the default MCP authorization resolver.
   *
   * This hook replaces the default authentication flow, including the plugin's `access`. It must
   * set `req.user` to the authenticated Payload user, or to `null` for an anonymous caller, before
   * returning.
   */
  overrideGetAuthorizedMCP?: (
    args: {
      pluginConfig: SanitizedMCPPluginConfig
    } & GetAuthorizedMCPArgs,
  ) => MaybePromise<AuthorizedMCP>
  prompts?: Record<string, Prompt>
  resources?: Record<string, Resource>
  /** Cross-cutting tools (not scoped to any collection or global). */
  tools?: MCPTopLevelToolsMap
}

export type MCPOAuthConfig = MCPBuiltinOAuthConfig | MCPExternalOAuthConfig

/**
 * This Payload app is the authorization server. Users sign in to the admin panel and allow the
 * MCP client, which then gets an access token for them.
 *
 * How a client signs in, and where each hook runs, with the default `/api` route:
 *
 * 1. `POST /api/mcp` without a token is answered with a `401` that links to the metadata, which
 *    lists the endpoints below.
 * 2. `POST /api/mcp/oauth/register`: the client registers and gets a `client_id`.
 * 3. `GET /api/mcp/oauth/authorize`: the client opens this in the user's browser. Users who aren't
 *    logged in to the admin panel log in first. The plugin's `access` decides whether they see the
 *    Allow page.
 * 4. `POST /api/mcp/oauth/authorize`: the user clicks Allow. `access` runs again, then `issueToken`
 *    creates the tokens. The browser returns to the client with a one-time code that holds them.
 * 5. `POST /api/mcp/oauth/token` with `grant_type=authorization_code`: the client trades the code
 *    for the tokens. If they include a refresh token and `refreshToken` is set, it runs on that
 *    refresh token, so the code only works once. Otherwise the code works until it expires, a
 *    minute after the user clicked Allow.
 * 6. `POST /api/mcp` with the access token: Payload's auth strategies check it, and `authenticate`
 *    runs if none of them accepted it.
 * 7. `POST /api/mcp/oauth/token` with `grant_type=refresh_token`: once the access token expires,
 *    `refreshToken` trades the refresh token for new tokens.
 *
 * A client that already has a token for the user from another service can skip steps 3 to 5 with
 * `POST /api/mcp/oauth/token` and `grant_type=urn:ietf:params:oauth:grant-type:token-exchange`.
 * `exchangeToken` trades that token for this app's tokens, and the client continues at step 6.
 */
export type MCPBuiltinOAuthConfig = {
  /**
   * Trades a token the client already has for the user, e.g. from your identity provider, for
   * this app's tokens, so the user doesn't sign in or click Allow. Clients send it to the token
   * endpoint as an OAuth token exchange (RFC 8693), which is only offered when this is set. `req`
   * is the MCP client's request, without a user. Only used together with `issueToken`, and the
   * refresh token it returns goes to `refreshToken` like any other. Requests with an `actor_token`
   * (delegation), a `resource` or `audience` other than the MCP endpoint, a
   * `requested_token_type` other than an access token, or a `scope` are refused before this
   * runs.
   *
   * Return `null` to refuse the token. Payload doesn't check it, so anyone holding a token you
   * accept can sign in as its user without being asked. Verify JWTs with your identity provider's
   * keys, issuer, and audience, e.g. with `jwtVerify` from `jose`, and ask the service that issued
   * other tokens. Only decoding a JWT isn't enough, since anyone can create one.
   */
  exchangeToken?: (args: {
    /** The MCP client that sent the token, as it registered. */
    client: { name: string }
    req: PayloadRequest
    /** The token, from the request's `subject_token`. */
    subjectToken: string
    /**
     * What kind of token it is, from the request's `subject_token_type`, e.g.
     * `urn:ietf:params:oauth:token-type:access_token`.
     */
    subjectTokenType: string
  }) => MaybePromise<MCPOAuthTokens | null>
  /**
   * Creates the tokens the MCP client gets when the user clicks Allow. `req` is the user's own
   * browser request, so `req.user` is the user who allowed it. Pass `authenticate` too if
   * Payload's auth strategies don't accept the access token.
   *
   * @default a Payload login token for that user that only works for MCP, with a refresh token when
   * the collection uses sessions. Its session is labelled with the client's name.
   */
  issueToken?: (args: {
    /** The MCP client the user allowed, with the address it returns to. */
    client: { name: string; redirectURI: string }
    req: PayloadRequest
  }) => MaybePromise<MCPOAuthTokens>
  /**
   * Trades a refresh token from `issueToken`, `exchangeToken`, or an earlier refresh, for new
   * tokens. Return `null` when it's no longer valid, and the client sends the user through sign-in
   * again. `req` is the MCP client's request, without a user. Only used together with
   * `issueToken`.
   *
   * OAuth requires noticing copied refresh tokens: return a new refresh token every time, and
   * revoke the tokens when an already used refresh token comes back.
   *
   * It also runs when the client trades its authorization code, on the refresh token from
   * `issueToken`, with `reuseInterval: 0`. OAuth requires a code to work only once, so refuse that
   * refresh token if it was used before, even moments ago.
   */
  refreshToken?: (args: {
    refreshToken: string
    req: PayloadRequest
    /**
     * How long a refresh token that was just used may still be accepted, in milliseconds, e.g. for
     * clients that refresh twice at once. `0` means not at all. When it's missing, use your usual
     * leeway.
     */
    reuseInterval?: number
  }) => MaybePromise<MCPOAuthTokens | null>
  type: 'builtin'
} & MCPOAuthSharedConfig

export type MCPOAuthTokens = {
  accessToken: string
  /** Seconds until the access token expires. */
  expiresIn?: number
  /** Lets the client get new tokens without the user, through `refreshToken`. */
  refreshToken?: string
}

/** Another service, e.g. your identity provider, is the authorization server. */
export type MCPExternalOAuthConfig = {
  /**
   * The authorization servers that issue access tokens for MCP clients. Clients require each one
   * to exactly match the `issuer` in that server's metadata, so pass a function when the exact
   * value is only known at runtime, e.g. from the server's OpenID configuration or per host.
   */
  authorizationServers: ((args: { req: PayloadRequest }) => MaybePromise<string[]>) | string[]
  /**
   * Scopes MCP clients should request, e.g. `['openid', 'email', 'profile']`. Without them,
   * clients request none, which some authorization servers reject or answer with a token that
   * doesn't identify the user.
   */
  scopes?: string[]
  type: 'external'
} & MCPOAuthSharedConfig

type MCPOAuthSharedConfig = {
  /**
   * Called on MCP requests with a bearer token that Payload's auth strategies didn't accept.
   * Return the Payload user, including its `collection`, or `null` to answer with the OAuth challenge.
   */
  authenticate?: (args: {
    req: PayloadRequest
    token: string
  }) => MaybePromise<PayloadRequest['user']>
  /**
   * The URL clients call to reach the MCP endpoint. The metadata link and the built-in
   * authorization server's issuer are based on it.
   *
   * @default the absolute URL of `/api/mcp`, based on `serverURL` or the request URL
   */
  resource?: ((args: { req: PayloadRequest }) => string) | string
}

export type SanitizedMCPPluginConfig = {
  items: MCPItem[]
  /** `undefined` when OAuth is turned off. */
  oauth?: MCPOAuthConfig
} & Pick<MCPPluginConfig, 'access' | 'disabled' | 'hooks' | 'mcp' | 'overrideGetAuthorizedMCP'>

export type MCPServerOptions = {
  options?: McpServerOptions
  serverInfo?: Partial<Implementation>
}

/**
 * One MCP primitive plus the metadata needed for config-driven filtering and
 * registration.
 *
 * - `configKey`: the config identifier, e.g. `find` or `echo`.
 * - `mcpName`: the MCP wire name, e.g. `findDocuments` or `echo`.
 * - `label`: human-readable display text.
 */
export type MCPItemBase = {
  configKey: string
  label: string
  mcpName: string
}

export type CollectionMCPItem = {
  collectionSlug: CollectionSlug
  tool: CollectionTool
  type: 'collectionTool'
} & MCPItemBase

export type GlobalMCPItem = {
  globalSlug: GlobalSlug
  tool: GlobalTool
  type: 'globalTool'
} & MCPItemBase

export type MCPItem =
  | ({
      prompt: Prompt
      type: 'prompt'
    } & MCPItemBase)
  | ({
      resource: Resource
      type: 'resource'
    } & MCPItemBase)
  | ({
      tool: Tool
      type: 'tool'
    } & MCPItemBase)
  | CollectionMCPItem
  | GlobalMCPItem

/**
 * The MCP items and access mode authorized for this request. The authenticated user is available
 * as `req.user`.
 */
export type AuthorizedMCP = {
  items: MCPItem[]
  overrideAccess: boolean
}
