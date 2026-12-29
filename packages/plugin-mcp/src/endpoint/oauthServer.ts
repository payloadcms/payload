import type {
  OAuthClientInformationFull,
  OAuthTokens,
  OpenIdProviderDiscoveryMetadata,
} from '@modelcontextprotocol/server'
import type { Endpoint, PayloadHandler, PayloadRequest } from 'payload'

import { OAuthErrorCode } from '@modelcontextprotocol/server'
import { createHash } from 'crypto'
import { formatAdminURL } from 'payload/shared'

import type { MCPBuiltinOAuthConfig, MCPOAuthTokens } from '../types.js'

import { getPluginConfig } from '../utils/getPluginConfig.js'
import { seal, unseal } from '../utils/seal.js'
import { canUseMCP } from './access.js'
import { getMCPResource } from './oauth.js'
import { issueLoginToken, refreshLoginToken } from './oauthLoginToken.js'

export type Client = { name: string; redirectURIs: string[] }

export type Consent = {
  clientID: string
  codeChallenge: string
  collection: string
  redirectURI: string
  state: null | string
  userID: number | string
}

type Code = {
  clientID: string
  codeChallenge: string
  redirectURI: string
  tokens: MCPOAuthTokens
}

/** Why `MCPAuthorizeView` can't show the Allow form. */
export type AuthorizeViewError = 'expired' | 'forbidden' | 'invalid-link'

/** The admin page where users allow MCP clients, `MCPAuthorizeView`. */
export const authorizeViewPath = '/mcp/authorize'

type RefreshToken = {
  clientID: string
  refreshToken: string
}

const tokenExchangeGrantType = 'urn:ietf:params:oauth:grant-type:token-exchange'

/** The only kind of token a token exchange issues. */
const accessTokenType = 'urn:ietf:params:oauth:token-type:access_token'

type GrantType = 'authorization_code' | 'refresh_token' | typeof tokenExchangeGrantType

/**
 * Turns Payload into the OAuth authorization server for MCP clients when `oauth.type` is
 * `'builtin'`. Clients register, the user allows them after logging in to the admin panel, and
 * the client receives the tokens `issueToken` creates. `MCPBuiltinOAuthConfig` lists the steps
 * and where each hook runs.
 *
 * Clients, consent forms, authorization codes, and refresh tokens are encrypted and handed to the
 * client instead of being stored. Only the default tokens write to the database, to the user's
 * login sessions.
 */
export const oauthServerEndpoints: Endpoint[] = [
  {
    disableAuth: true,
    handler: (req) => withIssuer(req, (issuer) => metadataResponse({ issuer, req })),
    method: 'get',
    // OpenID discovery is the only metadata location MCP clients check below the issuer's path,
    // which lets this work under /api without a route at the site root
    path: '/mcp/oauth/.well-known/openid-configuration',
  },
  {
    disableAuth: true,
    handler: (req) => withIssuer(req, () => Response.json({ keys: [] })),
    method: 'get',
    path: '/mcp/oauth/jwks',
  },
  {
    disableAuth: true,
    handler: (req) => withIssuer(req, () => register(req)),
    method: 'post',
    path: '/mcp/oauth/register',
  },
  {
    handler: (req) => withIssuer(req, () => authorize(req)),
    method: 'get',
    path: '/mcp/oauth/authorize',
  },
  {
    handler: (req) => withIssuer(req, (issuer) => approve({ issuer, req })),
    method: 'post',
    path: '/mcp/oauth/authorize',
  },
  {
    disableAuth: true,
    handler: (req) => withIssuer(req, () => token(req)),
    method: 'post',
    path: '/mcp/oauth/token',
  },
]

/** The authorization server URL, or `undefined` when Payload isn't the authorization server. */
const getIssuer = (req: PayloadRequest): string | undefined =>
  getPluginConfig({ config: req.payload.config }).oauth?.type === 'builtin'
    ? `${getMCPResource({ req })}/oauth`
    : undefined

const withIssuer = (
  req: PayloadRequest,
  handler: (issuer: string) => Promise<Response> | Response,
): Promise<Response> | Response => {
  const issuer = getIssuer(req)
  return issuer ? handler(issuer) : new Response(null, { status: 404 })
}

/**
 * The user logged in to this browser, who can allow MCP clients. Tokens and API keys in the
 * `Authorization` header can't, or an MCP client could use its access token to approve itself a
 * new, separate login.
 */
const getBrowserUser = (req: PayloadRequest): PayloadRequest['user'] =>
  req.headers.has('Authorization') ? null : req.user

const metadataResponse = ({ issuer, req }: { issuer: string; req: PayloadRequest }): Response =>
  Response.json(
    {
      authorization_endpoint: `${issuer}/authorize`,
      authorization_response_iss_parameter_supported: true,
      code_challenge_methods_supported: ['S256'],
      grant_types_supported: getGrantTypes(req),
      // Required by OpenID discovery. No ID tokens are issued.
      id_token_signing_alg_values_supported: ['RS256'],
      issuer,
      jwks_uri: `${issuer}/jwks`,
      registration_endpoint: `${issuer}/register`,
      response_types_supported: ['code'],
      subject_types_supported: ['public'],
      token_endpoint: `${issuer}/token`,
      token_endpoint_auth_methods_supported: ['none'],
    } satisfies OpenIdProviderDiscoveryMetadata,
    // Not cached, since without `serverURL` its URLs come from the request
    { headers: { 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' } },
  )

const register: PayloadHandler = async (req) => {
  const { client_name, redirect_uris } = await req.json!().catch(() => ({}))

  if (
    !Array.isArray(redirect_uris) ||
    !redirect_uris.length ||
    !redirect_uris.every(isValidRedirectURI)
  ) {
    return Response.json({ error: OAuthErrorCode.InvalidRedirectUri }, { status: 400 })
  }

  const client: Client = {
    name: typeof client_name === 'string' ? client_name : 'An MCP client',
    redirectURIs: redirect_uris,
  }

  return Response.json(
    {
      client_id: seal({ type: 'client', data: client, req }),
      client_name: client.name,
      grant_types: getGrantTypes(req),
      redirect_uris: client.redirectURIs,
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
    } satisfies OAuthClientInformationFull,
    { status: 201 },
  )
}

const authorize: PayloadHandler = async (req) => {
  const url = new URL(req.url!)
  const params = url.searchParams
  const clientID = params.get('client_id')
  const client = unseal<Client>({ type: 'client', req, value: clientID })
  // Optional when the client registered only one
  const redirectURI =
    params.get('redirect_uri') ??
    (client?.redirectURIs.length === 1 ? client.redirectURIs[0]! : null)

  // Never redirect to an address the client didn't register
  if (!client || !redirectURI || !client.redirectURIs.includes(redirectURI)) {
    return redirectToAuthorizeView({ params: { error: 'invalid-link' }, req })
  }

  const state = params.get('state')
  const codeChallenge = params.get('code_challenge')

  // Not sent to the client's address: anyone can register a client, so that would let a link to
  // this site send users to any site without them doing anything
  if (
    params.get('response_type') !== 'code' ||
    params.get('code_challenge_method') !== 'S256' ||
    !codeChallenge
  ) {
    return redirectToAuthorizeView({ params: { error: 'invalid-link' }, req })
  }

  const user = getBrowserUser(req)

  if (!user) {
    const loginURL = formatAdminURL({
      adminRoute: req.payload.config.routes.admin,
      path: req.payload.config.admin.routes.login,
    })

    return new Response(null, {
      headers: {
        Location: `${loginURL}?redirect=${encodeURIComponent(url.pathname + url.search)}`,
      },
      status: 302,
    })
  }

  // Users who can't use MCP aren't asked to allow a client that couldn't do anything for them
  if (!(await canUseMCP({ req }))) {
    return redirectToAuthorizeView({ params: { error: 'forbidden' }, req })
  }

  const consent: Consent = {
    clientID: clientID!,
    codeChallenge,
    collection: user.collection,
    redirectURI,
    state,
    userID: user.id,
  }

  return redirectToAuthorizeView({
    params: { consent: seal({ type: 'consent', data: consent, expiresInSeconds: 20 * 60, req }) },
    req,
  })
}

const approve = async ({
  issuer,
  req,
}: {
  issuer: string
  req: PayloadRequest
}): Promise<Response> => {
  // The Allow page is part of the admin panel, which other sites may be able to frame. Only
  // accepting clicks from a top-level page stops them from tricking users into clicking Allow.
  // Browsers too old to send the header get through here, but the page hides its buttons in frames.
  const fetchDestination = req.headers.get('Sec-Fetch-Dest')
  // Only the Allow page itself may submit the form, not a copy of it on another site
  const fetchSite = req.headers.get('Sec-Fetch-Site')
  if (
    (fetchDestination && fetchDestination !== 'document') ||
    (fetchSite && fetchSite !== 'same-origin')
  ) {
    return new Response(null, { status: 403 })
  }

  const form = new URLSearchParams(await req.text!())
  const consent = unseal<Consent>({ type: 'consent', req, value: form.get('consent') })
  const client = consent && unseal<Client>({ type: 'client', req, value: consent.clientID })
  const user = getBrowserUser(req)

  // The form is only valid for the user it was shown to
  if (
    !consent ||
    !client ||
    user?.id !== consent.userID ||
    user.collection !== consent.collection
  ) {
    return redirectToAuthorizeView({ params: { error: 'expired' }, req })
  }

  const { clientID, codeChallenge, redirectURI, state } = consent

  // Responses to the client name this server in `iss`, so clients that use several authorization
  // servers can tell which one answered
  if (form.get('decision') !== 'allow') {
    return redirect({
      params: { error: OAuthErrorCode.AccessDenied, iss: issuer, state },
      redirectURI,
    })
  }

  // Checked again since the Allow page was shown, so no tokens are issued to users who lost access
  if (!(await canUseMCP({ req }))) {
    return redirectToAuthorizeView({ params: { error: 'forbidden' }, req })
  }

  const code: Code = {
    clientID,
    codeChallenge,
    redirectURI,
    tokens: await getTokenHooks(req).issueToken({
      client: { name: client.name, redirectURI },
      req,
    }),
  }

  return redirect({
    params: {
      code: seal({ type: 'code', data: code, expiresInSeconds: 60, req }),
      iss: issuer,
      state,
    },
    redirectURI,
  })
}

const token: PayloadHandler = async (req) => {
  const form = new URLSearchParams(await req.text!())
  const clientID = form.get('client_id')
  const grantType = getGrantTypes(req).find((type) => type === form.get('grant_type'))

  if (!grantType) {
    return Response.json(
      {
        error: form.get('grant_type')
          ? OAuthErrorCode.UnsupportedGrantType
          : OAuthErrorCode.InvalidRequest,
      },
      { status: 400 },
    )
  }

  const grant = grants[grantType]

  if (!clientID || grant.params.some((param) => !form.get(param))) {
    return Response.json({ error: OAuthErrorCode.InvalidRequest }, { status: 400 })
  }

  const tokens = await grant.getTokens({ clientID, form, req })

  if ('error' in tokens) {
    return Response.json(tokens, { status: 400 })
  }

  return Response.json(
    {
      access_token: tokens.accessToken,
      expires_in: tokens.expiresIn,
      // Token exchange responses say what kind of token they issued
      issued_token_type: grantType === tokenExchangeGrantType ? accessTokenType : undefined,
      refresh_token:
        tokens.refreshToken &&
        seal({
          type: 'refresh',
          data: { clientID, refreshToken: tokens.refreshToken } satisfies RefreshToken,
          req,
        }),
      token_type: 'Bearer',
    } satisfies { issued_token_type?: string } & OAuthTokens,
    { headers: { 'Cache-Control': 'no-store' } },
  )
}

type GrantArgs = {
  clientID: string
  form: URLSearchParams
  req: PayloadRequest
}

/** The tokens a grant issued, or the OAuth error the token endpoint responds with. */
type GrantResult = { error: OAuthErrorCode } | MCPOAuthTokens

const redeemCode = async ({ clientID, form, req }: GrantArgs): Promise<GrantResult> => {
  const code = unseal<Code>({ type: 'code', req, value: form.get('code') })

  if (
    code?.clientID === clientID &&
    // OAuth 2.1 clients leave it out, since PKCE does its job. OAuth 2.0 clients send it, and it must
    // match then.
    (!form.has('redirect_uri') || form.get('redirect_uri') === code.redirectURI) &&
    // PKCE: only the client that started the sign-in knows the verifier
    createHash('sha256')
      .update(form.get('code_verifier') ?? '')
      .digest('base64url') === code.codeChallenge
  ) {
    // A code must only work once. Trading it also trades its refresh token, with no leeway, so
    // using the code again counts as a copied refresh token: it's refused, and the tokens revoked.
    const hooks = getTokenHooks(req)
    const tokens =
      hooks.refreshToken && code.tokens.refreshToken
        ? await hooks.refreshToken({
            refreshToken: code.tokens.refreshToken,
            req,
            reuseInterval: 0,
          })
        : code.tokens

    if (tokens) {
      return tokens
    }
  }

  return { error: OAuthErrorCode.InvalidGrant }
}

const refresh = async ({ clientID, form, req }: GrantArgs): Promise<GrantResult> => {
  const refreshToken = unseal<RefreshToken>({
    type: 'refresh',
    req,
    value: form.get('refresh_token'),
  })

  // Only the client a refresh token was issued to can use it
  const tokens =
    refreshToken?.clientID === clientID &&
    (await getTokenHooks(req).refreshToken?.({
      refreshToken: refreshToken.refreshToken,
      req,
    }))

  return tokens || { error: OAuthErrorCode.InvalidGrant }
}

const exchange = async ({ clientID, form, req }: GrantArgs): Promise<GrantResult> => {
  const client = unseal<Client>({ type: 'client', req, value: clientID })

  // Token exchange has no grant to be invalid, so RFC 8693 refuses the request instead. Only
  // registered clients, so `exchangeToken` knows which one is asking. Delegation, where an
  // `actor_token` says who acts for the user, is refused, since nothing would validate that token.
  if (!client || form.has('actor_token') || form.has('actor_token_type')) {
    return { error: OAuthErrorCode.InvalidRequest }
  }

  // The tokens only work for this MCP endpoint, whether the client names it as `resource` or
  // `audience`
  const resource = getMCPResource({ req })
  if (
    [...form.getAll('resource'), ...form.getAll('audience')].some(
      (requested) => requested !== resource,
    )
  ) {
    return { error: OAuthErrorCode.InvalidTarget }
  }

  // Clients that ask for another kind of token, e.g. an ID token, couldn't use the access token
  if (form.has('requested_token_type') && form.get('requested_token_type') !== accessTokenType) {
    return { error: OAuthErrorCode.InvalidRequest }
  }

  // The tokens have no scopes, since access control decides what the user can do, so the response
  // couldn't say which of the requested scopes it grants, as RFC 8693 requires
  if (form.has('scope')) {
    return { error: OAuthErrorCode.InvalidScope }
  }

  const tokens = await getTokenHooks(req).exchangeToken?.({
    client: { name: client.name },
    req,
    subjectToken: form.get('subject_token')!,
    subjectTokenType: form.get('subject_token_type')!,
  })

  return tokens || { error: OAuthErrorCode.InvalidRequest }
}

/** The parameters each grant type needs at the token endpoint, and how it gets the tokens. */
const grants: Record<
  GrantType,
  {
    getTokens: (args: GrantArgs) => Promise<GrantResult>
    params: string[]
  }
> = {
  authorization_code: { getTokens: redeemCode, params: ['code', 'code_verifier'] },
  refresh_token: { getTokens: refresh, params: ['refresh_token'] },
  [tokenExchangeGrantType]: {
    getTokens: exchange,
    params: ['subject_token', 'subject_token_type'],
  },
}

/** The grant types the token endpoint accepts. Token exchange needs `exchangeToken`. */
const getGrantTypes = (req: PayloadRequest): GrantType[] =>
  getTokenHooks(req).exchangeToken
    ? ['authorization_code', 'refresh_token', tokenExchangeGrantType]
    : ['authorization_code', 'refresh_token']

/** The token hooks, or the defaults for Payload login tokens, which don't exchange tokens. */
const getTokenHooks = (req: PayloadRequest) => {
  const oauth = getPluginConfig({ config: req.payload.config }).oauth as MCPBuiltinOAuthConfig

  return oauth.issueToken
    ? {
        exchangeToken: oauth.exchangeToken,
        issueToken: oauth.issueToken,
        refreshToken: oauth.refreshToken,
      }
    : { exchangeToken: undefined, issueToken: issueLoginToken, refreshToken: refreshLoginToken }
}

const redirect = ({
  params,
  redirectURI,
}: {
  params: Record<string, null | string>
  redirectURI: string
}): Response => {
  const location = new URL(redirectURI)

  for (const [key, value] of Object.entries(params)) {
    if (value) {
      location.searchParams.set(key, value)
    }
  }

  return new Response(null, { headers: { Location: location.href }, status: 302 })
}

/**
 * Accepts https, http to the user's own computer only, since the code would otherwise travel
 * unencrypted, and app schemes like `cursor://` that desktop apps register to receive the code.
 */
const isValidRedirectURI = (uri: unknown): boolean => {
  if (typeof uri !== 'string' || !URL.canParse(uri) || uri.includes('#')) {
    return false
  }

  const { hostname, protocol } = new URL(uri)

  if (protocol === 'http:') {
    return ['[::1]', '127.0.0.1', 'localhost'].includes(hostname)
  }

  // Browser schemes that run or show content instead of sending the code to an app
  return protocol !== 'javascript:' && protocol !== 'data:'
}

/** Sends the browser to `MCPAuthorizeView`, with the Allow form or the reason it can't show it. */
const redirectToAuthorizeView = ({
  params,
  req,
}: {
  params: { consent: string } | { error: AuthorizeViewError }
  req: PayloadRequest
}): Response => {
  const viewURL = formatAdminURL({
    adminRoute: req.payload.config.routes.admin,
    path: authorizeViewPath,
  })

  return new Response(null, {
    headers: { Location: `${viewURL}?${new URLSearchParams(params)}` },
    status: 302,
  })
}
