import type { JsonSchemaType, OAuthClientProvider } from '@modelcontextprotocol/client'
import type { MCPOAuthConfig, SanitizedMCPPluginConfig } from '@payloadcms/plugin-mcp'
import type { Payload, PayloadRequest, UploadInstructions } from 'payload'

import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { oauthProtectedResourceHandler } from '@payloadcms/plugin-mcp'
import { createHash, randomUUID } from 'crypto'
import { readFile } from 'fs/promises'
import path from 'path'
import { fileURLToPath } from 'url'
import { describe, expect, onTestFinished, vi } from 'vitest'

import type { RESTClient } from '../__helpers/shared/RESTClient.js'
import type { TestFileServer } from '../__helpers/shared/startTestFileServer.js'

import { startTestFileServer } from '../__helpers/shared/startTestFileServer.js'
import { devUser } from '../credentials.js'
import { getToolDoc, getToolText } from './helpers/mcpClient.js'
import { createMcpTests, protocolEras, test } from './helpers/mcpFixtures.js'
const dirname = path.dirname(fileURLToPath(import.meta.url))
type CreateOneDocumentInput = {
  data: Record<string, unknown>
  depth?: number
  draft?: boolean
  fallbackLocale?: string
  file?: Record<string, unknown>
  locale?: string
  returning?: boolean
  select?: Record<string, unknown>
  slug: string
}
const callCreateDocumentsWithOne = async (
  client: Client,
  {
    arguments: { data, file, ...options },
  }: {
    arguments: CreateOneDocumentInput
  },
) =>
  client.callTool({
    arguments: {
      returning: true,
      ...options,
      documents: [{ data, ...(file ? { file } : {}) }],
    },
    name: 'createDocuments',
  })
const getCreatedDocument = <T = Record<string, unknown>>(
  result: Parameters<typeof getToolDoc>[0],
): T => {
  const batch = getToolDoc<{
    docs: Array<{
      doc: T
      index: number
    }>
    errors: Array<{
      index: number
      message: string
    }>
  }>(result)
  if (batch.docs.length !== 1 || batch.errors.length > 0) {
    throw new Error(`Expected exactly one created document: ${JSON.stringify(batch)}`)
  }
  return batch.docs[0]!.doc
}
/**
 * Reports JSON Schema draft 2020-12 violations in a tool's `input_schema
 */
function draft2020Violations(schema: unknown, rootPath: string): string[] {
  const errors: string[] = []
  const walk = (node: any, jsonPath: string): void => {
    if (Array.isArray(node)) {
      node.forEach((child, index) => walk(child, `${jsonPath}/${index}`))
      return
    }
    if (!node || typeof node !== 'object') {
      return
    }
    if (typeof node.$schema === 'string' && !node.$schema.includes('2020-12')) {
      errors.push(`${jsonPath}: non-2020-12 $schema "${node.$schema}"`)
    }
    if ('definitions' in node) {
      errors.push(`${jsonPath}: draft-07 "definitions" (2020-12 uses "$defs")`)
    }
    if (typeof node.$ref === 'string' && node.$ref.startsWith('#/definitions/')) {
      errors.push(`${jsonPath}: $ref into draft-07 "definitions"`)
    }
    if (Array.isArray(node.required) && new Set(node.required).size !== node.required.length) {
      errors.push(`${jsonPath}: duplicate "required" entries [${node.required.join(', ')}]`)
    }
    if (
      Array.isArray(node.type) &&
      (node.type.length === 0 || new Set(node.type).size !== node.type.length)
    ) {
      errors.push(`${jsonPath}: invalid "type" array [${node.type.join(', ')}]`)
    }
    for (const keyword of ['allOf', 'anyOf', 'oneOf']) {
      if (keyword in node && (!Array.isArray(node[keyword]) || node[keyword].length === 0)) {
        errors.push(`${jsonPath}: empty "${keyword}"`)
      }
    }
    for (const [key, value] of Object.entries(node)) {
      walk(value, `${jsonPath}/${key}`)
    }
  }
  walk(schema, rootPath)
  return errors
}
const enableOAuth = (
  payload: Payload,
  oauth: MCPOAuthConfig = { type: 'external', authorizationServers: ['https://auth.example.com'] },
) => {
  const plugin = payload.config.plugins?.find(
    (plugin) => plugin.slug === '@payloadcms/plugin-mcp',
  ) as any
  plugin.sanitizedOptions.oauth = oauth
  onTestFinished(() => {
    delete plugin.sanitizedOptions.oauth
  })
}
/** Sets a plugin option that the test config leaves unset, for the current test only. */
const setPluginOption = <TKey extends 'access' | 'overrideGetAuthorizedMCP'>({
  key,
  payload,
  value,
}: {
  key: TKey
  payload: Payload
  value: SanitizedMCPPluginConfig[TKey]
}) => {
  const plugin = payload.config.plugins?.find(
    (plugin) => plugin.slug === '@payloadcms/plugin-mcp',
  ) as any
  plugin.sanitizedOptions[key] = value
  onTestFinished(() => {
    delete plugin.sanitizedOptions[key]
  })
}
const getLoginToken = async (restClient: RESTClient): Promise<string> => {
  const { token } = await restClient
    .POST('/users/login', {
      body: JSON.stringify({ email: devUser.email, password: devUser.password }),
    })
    .then((res) => res.json())

  return token
}
const postInitialize = ({
  authorization,
  restClient,
}: {
  authorization?: string
  restClient: RESTClient
}) =>
  restClient.POST('/mcp', {
    body: JSON.stringify({
      id: 1,
      jsonrpc: '2.0',
      method: 'initialize',
      params: {
        capabilities: {},
        clientInfo: { name: 'oauth-test', version: '1.0.0' },
        protocolVersion: '2025-11-25',
      },
    }),
    headers: {
      Accept: 'application/json, text/event-stream',
      ...(authorization ? { Authorization: authorization } : {}),
    },
  })
test.suite('@payloadcms/plugin-mcp', { config: './config.ts', resetBetweenTests: false }, () => {
  describe.for(protocolEras)('$label', ({ protocolEra }) => {
    const { it, testModern } = createMcpTests({ protocolEra })

    test.afterEach(() => {
      vi.unstubAllEnvs()
    })
    it('should handle an era-supported basic request', async ({ mcp, protocolEra, getApiKey }) => {
      const apiKey = await getApiKey()
      const client = await mcp.connect(apiKey)
      // ping was removed from the modern wire vocabulary, but remains part of
      // the 2025 era and should retain its previous integration coverage.
      const response = protocolEra === 'legacy' ? await client.ping() : await client.listTools()
      expect(response).toBeDefined()
    })
    it('should negotiate the requested protocol era', async ({ mcp, protocolEra, getApiKey }) => {
      const apiKey = await getApiKey()
      const client = await mcp.connect(apiKey)
      expect(client.getProtocolEra()).toBe(protocolEra)
    })
    it('should reject invalid API keys before MCP handling', async ({ mcp }) => {
      await expect(mcp.connect('invalid-api-key')).rejects.toThrow()
      expect(
        mcp.getHTTPResponses().some(({ method, status }) => method === 'POST' && status === 401),
      ).toBe(true)
    })
    it('should keep simultaneous requests separate', async ({
      mcp,
      getApiKey,
      getLimitedApiKey,
    }) => {
      const [apiKey, limitedApiKey] = await Promise.all([getApiKey(), getLimitedApiKey()])
      const [client, limitedClient] = await Promise.all([
        mcp.connect(apiKey),
        mcp.connect(limitedApiKey),
      ])
      const [tools, limitedTools] = await Promise.all([
        client.listTools(),
        limitedClient.listTools(),
      ])
      expect(tools.tools.some((tool) => tool.name === 'updateGlobal')).toBe(true)
      expect(limitedTools.tools.some((tool) => tool.name === 'updateGlobal')).toBe(false)
    })
    it('should return JSON responses without SSE in either protocol era', async ({
      mcp,
      getApiKey,
    }) => {
      const apiKey = await getApiKey()
      const client = await mcp.connect(apiKey)
      await client.listTools()
      const responses = mcp.getHTTPResponses()
      const successfulPostResponses = responses.filter(
        ({ method, status }) => method === 'POST' && status === 200,
      )
      expect(successfulPostResponses.length).toBeGreaterThan(0)
      expect(
        successfulPostResponses.every(({ contentType }) => contentType === 'application/json'),
      ).toBe(true)
      expect(responses.some(({ contentType }) => contentType?.includes('text/event-stream'))).toBe(
        false,
      )
    })
    it('should reject misleading non-JSON content types', async ({ mcp, getApiKey }) => {
      const apiKey = await getApiKey()
      const response = await mcp.rawPost({
        apiKey,
        body: {},
        contentType: 'text/plain; profile=application/json',
      })
      expect(response.status).toBe(415)
      await expect(response.json()).resolves.toEqual({
        error: {
          code: -32000,
          message: 'Unsupported Media Type: Content-Type must be application/json',
        },
        id: null,
        jsonrpc: '2.0',
      })
    })
    it('should accept JSON content types case-insensitively and with parameters', async ({
      mcp,
      getApiKey,
    }) => {
      const apiKey = await getApiKey()
      const response = await mcp.rawPost({
        apiKey,
        body: {
          id: 1,
          jsonrpc: '2.0',
          method: 'initialize',
          params: {
            capabilities: {},
            clientInfo: { name: 'content-type-test', version: '1.0.0' },
            protocolVersion: '2025-11-25',
          },
        },
        contentType: 'Application/JSON; charset=utf-8',
      })
      expect(response.status).toBe(200)
    })
    it('should accept request bodies up to the configured maxRequestBodySize', async ({
      getApiKey,
      mcp,
    }) => {
      const apiKey = await getApiKey()
      const client = await mcp.connect(apiKey)
      const largeTitle = 'x'.repeat(4.5 * 1024 * 1024)

      const callResponse = await client.callTool({
        name: 'findDocuments',
        arguments: { slug: 'posts', where: { title: { equals: largeTitle } } },
      })

      expect(callResponse.isError).toBeFalsy()
      expect(getToolText(callResponse)).toContain('Total: 0 documents')
    })
    it('should reject request bodies over the configured maxRequestBodySize', async ({
      getApiKey,
      mcp,
    }) => {
      const apiKey = await getApiKey()

      const response = await mcp.rawPost({
        apiKey,
        body: {
          id: 1,
          jsonrpc: '2.0',
          method: 'ping',
          params: { padding: 'x'.repeat(5 * 1024 * 1024) },
        },
      })

      expect(response.status).toBe(413)
      await expect(response.json()).resolves.toEqual({
        id: null,
        error: {
          code: -32000,
          message: 'Payload Too Large: Request body must not exceed 5242880 bytes',
        },
        jsonrpc: '2.0',
      })
    })
    it('should answer invalid JSON with a JSON-RPC parse error', async ({
      getApiKey,
      restClient,
    }) => {
      const apiKey = await getApiKey()

      const response = await restClient.POST('/mcp', {
        body: '{"jsonrpc":',
        headers: {
          Accept: 'application/json, text/event-stream',
          Authorization: `users API-Key ${apiKey}`,
          'Content-Type': 'application/json',
        },
      })

      expect(response.status).toBe(400)
      await expect(response.json()).resolves.toEqual({
        id: null,
        error: { code: -32700, message: 'Parse error: Invalid JSON' },
        jsonrpc: '2.0',
      })
    })
    /* eslint-disable @vitest/no-standalone-expect -- testModern is a custom Vitest test registrar. */
    testModern(
      'should reject subscription streams without opening SSE',
      async ({ mcp, getApiKey }) => {
        const apiKey = await getApiKey()
        const client = await mcp.connect(apiKey)
        await expect(client.listen({ toolsListChanged: true })).rejects.toThrow(
          'Subscription limit reached',
        )
        const responses = mcp.getHTTPResponses()
        expect(responses.at(-1)).toMatchObject({
          contentType: 'application/json',
          method: 'POST',
          status: 200,
        })
        expect(
          responses.some(({ contentType }) => contentType?.includes('text/event-stream')),
        ).toBe(false)
      },
    )
    /* eslint-enable @vitest/no-standalone-expect */
    test.describe('API Keyed Access', () => {
      it('should not allow GET /api/mcp', async ({ getApiKey, restClient }) => {
        const apiKey = await getApiKey()
        const response = await restClient.GET(`/mcp`, {
          headers: {
            Authorization: `users API-Key ${apiKey}`,
          },
        })
        // MCP is POST-only; the optional GET stream answers 405 (Method Not Allowed)
        // per the Streamable HTTP spec, so clients skip the server-push stream.
        expect(response.status).toBe(405)
      })
      it('should not allow POST /api/mcp with unauthorized API key', async ({
        getApiKey,
        restClient,
      }) => {
        const apiKey = await getApiKey()
        const response = await restClient.POST('/mcp', {
          body: JSON.stringify({}),
          headers: {
            Accept: 'application/json, text/event-stream',
            Authorization: `users API-Key fake${apiKey}key`,
            'Content-Type': 'application/json',
          },
        })
        const json: any = await response.json()
        expect(response.status).toBe(401)
        expect(response.headers.get('WWW-Authenticate')).toBeNull()
        expect(json?.errors).toBeDefined()
        expect(json.errors[0].message).toBe(
          'Unauthorized, you must be logged in to make this request.',
        )
      })
      it('should run the auth strategies once per MCP request', async ({
        getApiKey,
        mcp,
        payload,
      }) => {
        const apiKeyStrategy = payload.authStrategies.find(({ name }) => name === 'users-api-key')!
        const authenticate = vi.spyOn(apiKeyStrategy, 'authenticate')
        onTestFinished(() => authenticate.mockRestore())

        const response = await mcp.rawPost({
          apiKey: await getApiKey(),
          body: {
            id: 1,
            jsonrpc: '2.0',
            method: 'initialize',
            params: {
              capabilities: {},
              clientInfo: { name: 'auth-count-test', version: '1.0.0' },
              protocolVersion: '2025-11-25',
            },
          },
        })

        expect(response.status).toBe(200)
        expect(authenticate).toHaveBeenCalledTimes(1)
      })
      it('should not accept Bearer API keys for default API-key auth', async ({
        getApiKey,
        restClient,
      }) => {
        const apiKey = await getApiKey()
        const response = await restClient.POST('/mcp', {
          body: JSON.stringify({}),
          headers: {
            Accept: 'application/json, text/event-stream',
            Authorization: `Bearer ${apiKey}`,
            'Content-Type': 'application/json',
          },
        })
        const json: any = await response.json()
        expect(response.status).toBe(401)
        expect(json?.errors).toBeDefined()
        expect(json.errors[0].message).toBe(
          'Unauthorized, you must be logged in to make this request.',
        )
      })
    })
    test.describe('Plugin access', () => {
      const initializeBody = {
        id: 1,
        jsonrpc: '2.0',
        method: 'initialize',
        params: {
          capabilities: {},
          clientInfo: { name: 'plugin-access-test', version: '1.0.0' },
          protocolVersion: '2025-11-25',
        },
      }

      it('should only let users the plugin access allows use MCP', async ({
        getApiKey,
        getLimitedApiKey,
        mcp,
        payload,
      }) => {
        setPluginOption({
          key: 'access',
          payload,
          value: ({ req }) => req.user?.email === devUser.email,
        })

        const denied = await mcp.rawPost({ apiKey: await getLimitedApiKey(), body: initializeBody })
        const allowed = await mcp.rawPost({ apiKey: await getApiKey(), body: initializeBody })

        expect(denied.status).toBe(403)
        await expect(denied.json()).resolves.toMatchObject({
          errors: [{ message: 'You are not allowed to perform this action.' }],
        })
        expect(allowed.status).toBe(200)
      })
      it('should give the plugin access the user and their permissions', async ({
        getApiKey,
        mcp,
        payload,
      }) => {
        const access = vi.fn(() => true)
        setPluginOption({ key: 'access', payload, value: access })

        await mcp.rawPost({ apiKey: await getApiKey(), body: initializeBody })

        expect(access).toHaveBeenCalledWith({
          permissions: expect.objectContaining({ canAccessAdmin: true }),
          req: expect.objectContaining({
            user: expect.objectContaining({ email: devUser.email }),
          }),
        })
      })
      it('should skip the plugin access when overrideAccess is enabled', async ({
        getApiKey,
        mcp,
        payload,
      }) => {
        const access = vi.fn(() => false)
        setPluginOption({ key: 'access', payload, value: access })
        vi.stubEnv('NODE_ENV', 'development')

        const client = await mcp.connect(await getApiKey(), { overrideAccess: true })
        const { tools } = await client.listTools()

        expect(tools.length).toBeGreaterThan(0)
        expect(access).not.toHaveBeenCalled()
      })
      it('should let overrideGetAuthorizedMCP replace the plugin access', async ({
        getApiKey,
        mcp,
        payload,
      }) => {
        const access = vi.fn(() => false)
        setPluginOption({ key: 'access', payload, value: access })
        setPluginOption({
          key: 'overrideGetAuthorizedMCP',
          payload,
          value: ({ overrideAccess, pluginConfig, req }) => {
            req.user = null
            return { items: pluginConfig.items, overrideAccess }
          },
        })

        const response = await mcp.rawPost({ apiKey: await getApiKey(), body: initializeBody })

        expect(response.status).toBe(200)
        expect(access).not.toHaveBeenCalled()
      })
    })
    test.describe('OAuth', () => {
      it('should challenge requests without an authenticated user', async ({
        payload,
        restClient,
      }) => {
        enableOAuth(payload)
        const challenge = `Bearer error="invalid_token", error_description="Unauthorized, you must be logged in to make this request.", resource_metadata="${restClient.serverURL}/api/mcp/oauth-protected-resource"`

        for (const authorization of [undefined, 'Bearer invalid-token']) {
          const response = await postInitialize({ authorization, restClient })
          expect(response.status).toBe(401)
          expect(response.headers.get('WWW-Authenticate')).toBe(challenge)
          expect(response.headers.get('Access-Control-Expose-Headers')).toBe('WWW-Authenticate')
        }

        const metadata = await restClient.GET('/mcp/oauth-protected-resource')
        expect(metadata.headers.get('Access-Control-Allow-Origin')).toBe('*')
        await expect(metadata.json()).resolves.toEqual({
          authorization_servers: ['https://auth.example.com'],
          bearer_methods_supported: ['header'],
          resource: `${restClient.serverURL}/api/mcp`,
        })

        const token = await getLoginToken(restClient)
        expect(
          (await postInitialize({ authorization: `Bearer ${token}`, restClient })).status,
        ).toBe(200)
      })
      it('should include the base path in the MCP address', async ({ payload, restClient }) => {
        enableOAuth(payload)
        // An app served under a Next.js base path
        vi.stubEnv('NEXT_BASE_PATH', '/cms')
        onTestFinished(() => {
          vi.unstubAllEnvs()
        })

        const response = await oauthProtectedResourceHandler({ config: payload.config })(
          new Request(`${restClient.serverURL}/.well-known/oauth-protected-resource/cms/api/mcp`),
        )

        await expect(response.json()).resolves.toMatchObject({
          resource: `${restClient.serverURL}/cms/api/mcp`,
        })
      })
      it('should challenge signed-out GET requests, which some clients use to find the sign-in', async ({
        payload,
        restClient,
      }) => {
        enableOAuth(payload)

        const response = await restClient.GET('/mcp')

        expect(response.status).toBe(401)
        expect(response.headers.get('WWW-Authenticate')).toContain(
          `resource_metadata="${restClient.serverURL}/api/mcp/oauth-protected-resource"`,
        )
      })
      it('should serve authorization servers returned by a function of the request', async ({
        payload,
        restClient,
      }) => {
        enableOAuth(payload, {
          type: 'external',
          authorizationServers: ({ req }: { req: PayloadRequest }) => [
            `${new URL(req.url!).origin}/issuer/`,
          ],
        })

        const metadata = await restClient
          .GET('/mcp/oauth-protected-resource')
          .then((res) => res.json())

        expect(metadata.authorization_servers).toEqual([`${restClient.serverURL}/issuer/`])
      })
      it('should challenge signed-out requests when access callbacks expect a user', async ({
        payload,
        restClient,
      }) => {
        enableOAuth(payload)
        const plugin = payload.config.plugins?.find(
          (plugin) => plugin.slug === '@payloadcms/plugin-mcp',
        ) as any
        const tool = plugin.sanitizedOptions.items.find(
          (item: any) => item.configKey === 'hiddenTool',
        )
        // With OAuth, only signed-in users can use MCP, so this callback expects a user
        const access = vi
          .spyOn(tool.tool, 'access')
          .mockImplementation(({ req }: any) => req.user.email.endsWith('@payloadcms.com'))
        onTestFinished(() => access.mockRestore())

        const response = await restClient.POST('/mcp', {
          body: JSON.stringify({ id: 1, jsonrpc: '2.0', method: 'tools/list', params: {} }),
          headers: { Accept: 'application/json, text/event-stream' },
        })

        expect(response.status).toBe(401)
      })
      it('should challenge signed-out requests before running the plugin access', async ({
        payload,
        restClient,
      }) => {
        enableOAuth(payload)
        const access = vi.fn(() => false)
        setPluginOption({ key: 'access', payload, value: access })

        const response = await postInitialize({ restClient })

        expect(response.status).toBe(401)
        expect(access).not.toHaveBeenCalled()
      })
      it('should tell clients which scopes to request', async ({ payload, restClient }) => {
        enableOAuth(payload, {
          type: 'external',
          authorizationServers: ['https://auth.example.com'],
          scopes: ['openid', 'email'],
        })

        const challenge = await restClient.POST('/mcp', {
          body: JSON.stringify({ id: 1, jsonrpc: '2.0', method: 'tools/list', params: {} }),
          headers: { Accept: 'application/json, text/event-stream' },
        })
        const metadata = await restClient
          .GET('/mcp/oauth-protected-resource')
          .then((res) => res.json())

        expect(challenge.headers.get('WWW-Authenticate')).toContain('scope="openid email"')
        expect(metadata.scopes_supported).toEqual(['openid', 'email'])
      })
      it('should base the metadata on oauth.resource when it is a function', async ({
        payload,
        restClient,
      }) => {
        enableOAuth(payload, {
          type: 'external',
          authorizationServers: ['https://auth.example.com'],
          resource: ({ req }) => `https://${req.headers.get('x-forwarded-host')}/api/mcp`,
        })
        const headers = { 'X-Forwarded-Host': 'mcp.example.com' }

        const challenge = await restClient.POST('/mcp', {
          auth: false,
          body: JSON.stringify({ id: 1, jsonrpc: '2.0', method: 'tools/list', params: {} }),
          headers: { ...headers, Accept: 'application/json, text/event-stream' },
        })
        const metadata = await restClient
          .GET('/mcp/oauth-protected-resource', { auth: false, headers })
          .then((res) => res.json())

        expect(challenge.headers.get('WWW-Authenticate')).toContain(
          'resource_metadata="https://mcp.example.com/api/mcp/oauth-protected-resource"',
        )
        expect(metadata.resource).toBe('https://mcp.example.com/api/mcp')
      })
      it('should tell auth strategies which address MCP access tokens are for', async ({
        getApiKey,
        mcp,
        payload,
      }) => {
        enableOAuth(payload, {
          type: 'external',
          authorizationServers: ['https://auth.example.com'],
          resource: 'https://mcp.example.com/api/mcp',
        })
        const apiKeyStrategy = payload.authStrategies.find(({ name }) => name === 'users-api-key')!
        const { authenticate } = apiKeyStrategy
        const resources: Array<string | undefined> = []
        const spy = vi.spyOn(apiKeyStrategy, 'authenticate').mockImplementation((args) => {
          resources.push(args.req?.context.mcp?.resource)
          return authenticate(args)
        })
        onTestFinished(() => spy.mockRestore())

        await mcp.rawPost({
          apiKey: await getApiKey(),
          body: { id: 1, jsonrpc: '2.0', method: 'tools/list', params: {} },
        })

        // plugin-mcp's own check, which decides the MCP user, runs last
        expect(resources.at(-1)).toBe('https://mcp.example.com/api/mcp')
      })
      it('should run requests as the authenticated user', async ({
        getLimitedApiKey,
        mcp,
        payload,
      }) => {
        enableOAuth(payload)
        const client = await mcp.connect(await getLimitedApiKey())
        const { tools } = await client.listTools()

        expect(tools.some((tool) => tool.name === 'findDocuments')).toBe(true)
        expect(tools.some((tool) => tool.name === 'updateGlobal')).toBe(false)
      })
      it('should run requests as the user oauth.authenticate returns', async ({
        payload,
        restClient,
        userId,
      }) => {
        const authenticate = vi.fn(
          async ({ req, token }: { req: PayloadRequest; token: string }) =>
            token === 'opaque-token'
              ? {
                  ...(await req.payload.findByID({
                    id: userId,
                    collection: 'users',
                    overrideAccess: true,
                  })),
                  collection: 'users',
                }
              : null,
        )
        enableOAuth(payload, { type: 'builtin', authenticate })

        const authenticated = await postInitialize({
          authorization: 'Bearer opaque-token',
          restClient,
        })
        expect(authenticated.status).toBe(200)
        expect(authenticate).toHaveBeenCalledWith(
          expect.objectContaining({ token: 'opaque-token' }),
        )

        const unknown = await postInitialize({ authorization: 'Bearer unknown-token', restClient })
        expect(unknown.status).toBe(401)
      })
      it('should not call oauth.authenticate for API key requests', async ({
        getApiKey,
        mcp,
        payload,
      }) => {
        const authenticate = vi.fn(() => null)
        enableOAuth(payload, { type: 'builtin', authenticate })

        const client = await mcp.connect(await getApiKey())
        await client.listTools()
        const invalidKey = await mcp.rawPost({
          apiKey: 'invalid-api-key',
          body: { id: 1, jsonrpc: '2.0', method: 'tools/list', params: {} },
        })

        expect(invalidKey.status).toBe(401)
        expect(authenticate).not.toHaveBeenCalled()
      })
      it('should not call oauth.authenticate for tokens Payload auth accepts', async ({
        payload,
        restClient,
      }) => {
        const authenticate = vi.fn(() => null)
        enableOAuth(payload, { type: 'builtin', authenticate })
        const token = await getLoginToken(restClient)

        const response = await postInitialize({ authorization: `Bearer ${token}`, restClient })

        expect(response.status).toBe(200)
        expect(authenticate).not.toHaveBeenCalled()
      })
    })
    test.describe('List', () => {
      it('should list tools', async ({ mcp, getApiKey, payload }) => {
        const apiKey = await getApiKey()
        const client = await mcp.connect(apiKey)
        const toolsResponse = await client.listTools()
        expect(toolsResponse).toBeDefined()
        expect(toolsResponse.tools).toBeDefined()
        expect(Array.isArray(toolsResponse.tools)).toBe(true)
        expect(toolsResponse.tools.length).toBeGreaterThan(0)
        const toolsByName: Record<string, any> = Object.fromEntries(
          toolsResponse.tools.map((t: { name: string }) => [t.name, t]),
        )
        const plugin = payload.config.plugins.find(
          (plugin) => plugin.slug === '@payloadcms/plugin-mcp',
        ) as any
        const pluginItems = plugin.sanitizedOptions.items
        const rollToolKeys = pluginItems
          .filter((item: any) => item.type === 'collectionTool' && item.collectionSlug === 'rolls')
          .map((item: any) => item.configKey)
        expect(rollToolKeys).not.toContain('create')
        const getConfigInfo = toolsByName['getConfigInfo']
        expect(getConfigInfo).toBeDefined()
        expect(getConfigInfo.description).toContain('List the Payload collection and global slugs')
        expect(getConfigInfo.annotations).toMatchObject({
          title: 'Config Info',
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
          readOnlyHint: true,
        })
        expect(
          pluginItems.find(
            (item: any) => item.type === 'tool' && item.configKey === 'getConfigInfo',
          )?.label,
        ).toBe('Config Info')
        const createDocuments = toolsByName['createDocuments']
        expect(createDocuments).toBeDefined()
        expect(createDocuments.description).toContain('Create one or more documents')
        expect(createDocuments.annotations).toMatchObject({
          title: 'Create Documents',
          destructiveHint: false,
          idempotentHint: false,
          openWorldHint: false,
          readOnlyHint: false,
        })
        expect(toolsByName.createDocument).toBeUndefined()
        const findDocuments = toolsByName['findDocuments']
        expect(findDocuments).toBeDefined()
        expect(findDocuments.description).toContain('Find documents in any collection')
        expect(findDocuments.annotations).toMatchObject({
          title: 'Find Documents',
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
          readOnlyHint: true,
        })
        expect(
          pluginItems.find(
            (item: any) =>
              item.type === 'collectionTool' &&
              item.collectionSlug === 'posts' &&
              item.configKey === 'find',
          )?.label,
        ).toBe('Find Posts')
        const countDocuments = toolsByName['countDocuments']
        expect(countDocuments).toBeDefined()
        expect(countDocuments.annotations).toMatchObject({
          title: 'Count Documents',
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
          readOnlyHint: true,
        })
        const duplicateDocument = toolsByName['duplicateDocument']
        expect(duplicateDocument).toBeDefined()
        expect(duplicateDocument.annotations).toMatchObject({
          title: 'Duplicate Document',
          destructiveHint: false,
          idempotentHint: false,
          openWorldHint: false,
          readOnlyHint: false,
        })
        const findDistinct = toolsByName['findDistinct']
        expect(findDistinct).toBeDefined()
        expect(findDistinct.annotations).toMatchObject({
          title: 'Find Distinct',
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
          readOnlyHint: true,
        })
        const findVersions = toolsByName['findVersions']
        expect(findVersions).toBeDefined()
        expect(findVersions.annotations).toMatchObject({
          title: 'Find Versions',
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
          readOnlyHint: true,
        })
        const restoreVersion = toolsByName['restoreVersion']
        expect(restoreVersion).toBeDefined()
        expect(restoreVersion.annotations).toMatchObject({
          title: 'Restore Version',
          destructiveHint: true,
          idempotentHint: false,
          openWorldHint: false,
          readOnlyHint: false,
        })
        // diceRoll: custom top-level tool
        const diceRoll = toolsByName['diceRoll']
        expect(diceRoll).toBeDefined()
        expect(diceRoll.description).toContain(
          'Rolls a virtual dice with a specified number of sides',
        )
        expect(diceRoll.annotations).toMatchObject({
          title: 'Dice Roll',
          destructiveHint: false,
          idempotentHint: false,
          openWorldHint: false,
          readOnlyHint: false,
        })
        expect(
          pluginItems.find((item: any) => item.type === 'tool' && item.configKey === 'diceRoll')
            ?.label,
        ).toBe('Dice Roll')
        const publish = toolsByName['publish']
        expect(publish).toBeDefined()
        expect(publish.annotations).toMatchObject({
          title: 'Publish Post',
          destructiveHint: false,
          idempotentHint: false,
          openWorldHint: false,
          readOnlyHint: false,
        })
        expect(
          pluginItems.find(
            (item: any) =>
              item.type === 'collectionTool' &&
              item.collectionSlug === 'posts' &&
              item.configKey === 'publish',
          )?.label,
        ).toBe('Publish Post')
        const auth = toolsByName['auth']
        expect(auth).toBeDefined()
        expect(auth.annotations).toMatchObject({
          title: 'Check Auth Status',
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
          readOnlyHint: true,
        })
        expect(toolsByName.hiddenTool).toBeUndefined()
        const createDocumentsTools = toolsResponse.tools.filter(
          (tool: { name: string }) => tool.name === 'createDocuments',
        )
        expect(createDocumentsTools).toHaveLength(1)
        expect(toolsByName.countDocuments).toBeDefined()
        expect(toolsByName.countVersions).toBeDefined()
        expect(toolsByName.duplicateDocument).toBeDefined()
        expect(toolsByName.findDistinct).toBeDefined()
        expect(toolsByName.findVersionByID).toBeDefined()
        expect(toolsByName.findVersions).toBeDefined()
        expect(toolsByName.getCollectionSchema).toBeDefined()
        expect(toolsByName.getUploadInstructions).toBeDefined()
        expect(toolsByName.restoreVersion).toBeDefined()
        expect(toolsByName.createDocuments.inputSchema.properties.slug).toBeDefined()
        expect(toolsByName.createDocuments.inputSchema.properties.slug.type).toBe('string')
        expect(toolsByName.createDocuments.inputSchema.properties.slug.enum).toBeUndefined()
        expect(toolsByName.createDocuments.inputSchema.properties.slug.description).toBe(
          'The target slug.',
        )
        expect(
          toolsByName.createDocuments.inputSchema.properties.overwriteExistingFiles,
        ).toBeUndefined()
        expect(toolsByName.createDocuments.inputSchema.properties.showHiddenFields).toBeUndefined()
        expect(toolsByName.login.inputSchema.properties.showHiddenFields).toBeUndefined()

        // Input Schemas — find tool (top-level metadata fields)
        expect(findDocuments.inputSchema).toBeDefined()
        expect(findDocuments.inputSchema.type).toBe('object')
        expect(findDocuments.inputSchema.properties).toBeDefined()
        expect(findDocuments.inputSchema.properties.slug).toBeDefined()
        expect(findDocuments.inputSchema.properties.slug.type).toBe('string')
        expect(findDocuments.inputSchema.properties.slug.enum).toBeUndefined()
        expect(findDocuments.inputSchema.properties.id).toBeDefined()
        expect(findDocuments.inputSchema.properties.id.description).toContain(
          'Document or version ID',
        )
        expect(findDocuments.inputSchema.properties.fallbackLocale).toBeDefined()
        expect(findDocuments.inputSchema.properties.fallbackLocale.anyOf).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ type: 'string' }),
            expect.objectContaining({ const: false }),
          ]),
        )
        expect(findDocuments.inputSchema.properties.limit).toBeDefined()
        expect(findDocuments.inputSchema.properties.limit.type).toBe('integer')
        expect(findDocuments.inputSchema.properties.limit.minimum).toBe(1)
        expect(findDocuments.inputSchema.properties.limit.maximum).toBe(100)
        expect(findDocuments.inputSchema.properties.limit.default).toBe(10)
        expect(findDocuments.inputSchema.properties.locale).toBeDefined()
        expect(findDocuments.inputSchema.properties.locale.type).toBe('string')
        expect(findDocuments.inputSchema.properties.page).toBeDefined()
        expect(findDocuments.inputSchema.properties.page.type).toBe('integer')
        expect(findDocuments.inputSchema.properties.page.minimum).toBe(1)
        expect(findDocuments.inputSchema.properties.page.default).toBe(1)
        expect(findDocuments.inputSchema.properties.pagination).toBeDefined()
        expect(findDocuments.inputSchema.properties.pagination.type).toBe('boolean')
        expect(findDocuments.inputSchema.properties.populate).toBeDefined()
        expect(findDocuments.inputSchema.properties.populate.type).toBe('object')
        expect(findDocuments.inputSchema.properties.populate.description).toContain(
          'control which fields to include from populated relationship or upload documents',
        )
        expect(findDocuments.inputSchema.properties.showHiddenFields).toBeUndefined()
        expect(findDocuments.inputSchema.properties.joins).toBeDefined()
        expect(findDocuments.inputSchema.properties.joins.description).toContain(
          'configure join field queries',
        )
        expect(findDocuments.inputSchema.properties.sort).toBeDefined()
        expect(findDocuments.inputSchema.properties.sort.anyOf).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ type: 'string' }),
            expect.objectContaining({ type: 'array' }),
          ]),
        )
        expect(findDocuments.inputSchema.properties.trash).toBeDefined()
        expect(findDocuments.inputSchema.properties.trash.type).toBe('boolean')
        expect(findDocuments.inputSchema.properties.where).toBeDefined()
        // Where clause is a $ref to a shared recursive schema: and/or groups plus field operators
        const whereRef: string = findDocuments.inputSchema.properties.where.$ref
        expect(whereRef).toMatch(/^#\/\$defs\//)
        const whereDef = findDocuments.inputSchema.$defs[whereRef.replace('#/$defs/', '')]
        expect(whereDef.type).toBe('object')
        expect(whereDef.properties.and.type).toBe('array')
        expect(whereDef.properties.or.type).toBe('array')
        expect(whereDef.additionalProperties.propertyNames.enum).toContain('equals')
        // Each document keeps its data and file together; shared options stay at the top level.
        expect(createDocuments.inputSchema).toBeDefined()
        expect(createDocuments.inputSchema.type).toBe('object')
        expect(createDocuments.inputSchema.properties).toBeDefined()
        expect(createDocuments.inputSchema.required).toBeDefined()
        expect(createDocuments.inputSchema.required).toContain('documents')
        expect(createDocuments.inputSchema.properties.documents).toMatchObject({
          minItems: 1,
          type: 'array',
        })
        expect(createDocuments.inputSchema.properties.documents.maxItems).toBeUndefined()
        expect(createDocuments.inputSchema.properties.documents.items.required).toContain('data')
        expect(createDocuments.inputSchema.properties.documents.items.properties.file).toBeDefined()
        expect(createDocuments.inputSchema.properties.depth).toBeDefined()
        expect(createDocuments.inputSchema.properties.draft).toBeDefined()
        expect(createDocuments.inputSchema.properties.fallbackLocale).toBeDefined()
        expect(createDocuments.inputSchema.properties.locale).toBeDefined()
        expect(createDocuments.inputSchema.properties.returning).toMatchObject({
          default: false,
          description: 'Return complete documents instead of only their IDs.',
        })
        expect(createDocuments.inputSchema.properties.select).toBeDefined()
        // Find tool: no `data` wrapper, just metadata fields
        expect(findDocuments.inputSchema).toBeDefined()
        expect(findDocuments.inputSchema.type).toBe('object')
        expect(findDocuments.inputSchema.properties).toBeDefined()
        expect(findDocuments.inputSchema.properties.id).toBeDefined()
        expect(findDocuments.inputSchema.properties.limit).toBeDefined()
        expect(findDocuments.inputSchema.properties.page).toBeDefined()
        expect(findDocuments.inputSchema.properties.select).toBeDefined()
        expect(findDocuments.inputSchema.properties.select.type).toBe('object')
        expect(findDocuments.inputSchema.properties.where).toBeDefined()
        expect(countDocuments.inputSchema.properties.slug).toBeDefined()
        expect(countDocuments.inputSchema.properties.locale).toBeDefined()
        expect(countDocuments.inputSchema.properties.locale.type).toBe('string')
        expect(countDocuments.inputSchema.properties.where).toBeDefined()
        expect(duplicateDocument.inputSchema.properties.id).toBeDefined()
        expect(duplicateDocument.inputSchema.properties.data).toBeDefined()
        expect(findDistinct.inputSchema.properties.field).toBeDefined()
        expect(findVersions.inputSchema.properties.slug).toBeDefined()
        expect(findVersions.inputSchema.properties.where).toBeDefined()
        expect(restoreVersion.inputSchema.properties.id).toBeDefined()
        const getUploadInstructions = toolsByName.getUploadInstructions
        expect(getUploadInstructions.inputSchema.properties.slug.type).toBe('string')
        expect(getUploadInstructions.inputSchema.properties.filename.type).toBe('string')
        expect(getUploadInstructions.inputSchema.properties.filesize.type).toBe('integer')
        expect(getUploadInstructions.inputSchema.properties.mimeType.type).toBe('string')
        // Custom top-level tool schema
        expect(diceRoll.inputSchema).toBeDefined()
        expect(diceRoll.inputSchema.type).toBe('object')
        expect(diceRoll.inputSchema.properties).toBeDefined()
        expect(diceRoll.inputSchema.properties.sides).toBeDefined()
        expect(diceRoll.inputSchema.properties.sides.minimum).toBe(2)
        expect(diceRoll.inputSchema.properties.sides.maximum).toBe(1000)
        expect(diceRoll.outputSchema).toBeUndefined()
        const scoredRoll = toolsByName['scoredRoll']
        expect(scoredRoll).toBeDefined()
        expect(scoredRoll.outputSchema.type).toBe('object')
        expect(scoredRoll.outputSchema.properties.result).toBeDefined()
        expect(scoredRoll.outputSchema.properties.sides).toBeDefined()
        expect(scoredRoll.outputSchema.required).toEqual(
          expect.arrayContaining(['result', 'sides']),
        )
        // The advertised schema is the side the server validates, where `z.object` allows extra keys
        expect(scoredRoll.outputSchema.additionalProperties).toBeUndefined()
        // Built-in tools only declare output schemas when their result has a fixed shape
        expect(toolsByName['findDocuments'].outputSchema).toBeUndefined()
        expect(toolsByName['getCollectionSchema'].outputSchema.required).toEqual(
          expect.arrayContaining(['schema', 'slug', 'upload']),
        )
        expect(toolsByName['getGlobalSchema'].outputSchema.required).toEqual(
          expect.arrayContaining(['schema', 'slug']),
        )
        expect(toolsByName['getUploadInstructions'].outputSchema.required).toEqual(['instructions'])
      })
      it('should return config info', async ({ mcp, getApiKey }) => {
        const apiKey = await getApiKey()
        const client = await mcp.connect(apiKey)
        const response = await client.callTool({ arguments: {}, name: 'getConfigInfo' })
        const text = getToolText(response)
        expect(text).toContain('Collections:')
        expect(text).toContain('posts')
        expect(text).toContain('Globals:')
        expect(text).toContain('site-settings')
      })
      it('should expose only tool input schemas that are valid JSON Schema draft 2020-12', async ({
        mcp,
        getApiKey,
      }) => {
        const apiKey = await getApiKey()
        const client = await mcp.connect(apiKey)
        const toolsResponse = await client.listTools()
        const tools = toolsResponse.tools as Array<{
          inputSchema?: object
          name: string
        }>
        // MCP clients validate each input_schema against the strict 2020-12 meta-schema. The SDK's own validator is
        // lenient (it only compiles), so lint for what the meta-schema enforces.
        const invalid = tools.flatMap((tool) =>
          tool.inputSchema ? draft2020Violations(tool.inputSchema, tool.name) : [],
        )
        expect(invalid).toEqual([])
      })
      it('should list tools injected by other plugins via slug and options', async ({
        mcp,
        getApiKey,
      }) => {
        const apiKey = await getApiKey()
        const client = await mcp.connect(apiKey)
        const toolsResponse = await client.listTools()
        const toolNames = toolsResponse.tools.map((t: { name: string }) => t.name)
        // Both plugins inject tools into mcp's options via slug discovery,
        // regardless of whether they are listed before or after mcp in the plugins array
        expect(toolNames).toContain('injectedBefore')
        expect(toolNames).toContain('injectedAfter')
      })
      it('should list resources', async ({ mcp, getApiKey }) => {
        const apiKey = await getApiKey()
        const client = await mcp.connect(apiKey)
        const resourcesResponse = await client.listResources()
        expect(resourcesResponse).toBeDefined()
        expect(resourcesResponse.resources).toBeDefined()
        expect(resourcesResponse.resources).toHaveLength(1)
        expect(resourcesResponse.resources[0].name).toBe('data')
        expect(resourcesResponse.resources[0].title).toBe('Data')
        expect(resourcesResponse.resources[0].uri).toBe('data://app')
        expect(resourcesResponse.resources[0].description).toBe(
          'Data is a resource that contains special data.',
        )
        expect(resourcesResponse.resources[0].mimeType).toBe('text/plain')
      })
      it('should list prompts', async ({ mcp, getApiKey }) => {
        const apiKey = await getApiKey()
        const client = await mcp.connect(apiKey)
        const promptsResponse = await client.listPrompts()
        expect(promptsResponse).toBeDefined()
        expect(promptsResponse.prompts).toBeDefined()
        expect(promptsResponse.prompts).toHaveLength(1)
        expect(promptsResponse.prompts[0].name).toBe('echo')
        expect(promptsResponse.prompts[0].title).toBe('Echo Prompt')
        expect(promptsResponse.prompts[0].description).toBe('Creates a prompt to process a message')
        expect(promptsResponse.prompts[0].arguments).toBeDefined()
        expect(promptsResponse.prompts[0].arguments).toHaveLength(1)
        expect(promptsResponse.prompts[0].arguments[0].name).toBe('message')
        expect(promptsResponse.prompts[0].arguments[0].required).toBe(true)
      })
      it('should list globals', async ({ mcp, getApiKey }) => {
        const apiKey = await getApiKey()
        const client = await mcp.connect(apiKey)
        const toolsResponse = await client.listTools()
        expect(toolsResponse).toBeDefined()
        expect(toolsResponse.tools).toBeDefined()
        const findGlobalTool = toolsResponse.tools.find((t: any) => t.name === 'findGlobal')
        expect(findGlobalTool).toBeDefined()
        expect(findGlobalTool.description).toContain('Find any Payload global')
        expect(findGlobalTool.annotations).toMatchObject({
          title: 'Find Site Settings',
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
          readOnlyHint: true,
        })
        expect(findGlobalTool.inputSchema.properties.slug.type).toBe('string')
        expect(findGlobalTool.inputSchema.properties.slug.enum).toBeUndefined()
        expect(findGlobalTool.inputSchema.properties.slug.description).toBe('The target slug.')
        expect(findGlobalTool.inputSchema.properties.select).toBeDefined()
        expect(findGlobalTool.inputSchema.properties.select.type).toBe('object')
        expect(findGlobalTool.inputSchema.properties.select.description).toContain(
          "Optional: define exactly which fields you'd like to return in the response",
        )
        expect(findGlobalTool.inputSchema.properties.populate).toBeDefined()
        expect(findGlobalTool.inputSchema.properties.populate.type).toBe('object')
        expect(findGlobalTool.inputSchema.properties.populate.description).toContain(
          'control which fields to include from populated relationship or upload documents',
        )
        expect(findGlobalTool.inputSchema.properties.showHiddenFields).toBeUndefined()

        const updateGlobalTool = toolsResponse.tools.find((t: any) => t.name === 'updateGlobal')
        expect(updateGlobalTool).toBeDefined()
        expect(updateGlobalTool.description).toContain('Update any Payload global')
        expect(updateGlobalTool.annotations).toMatchObject({
          title: 'Update Global',
          destructiveHint: true,
          idempotentHint: false,
          openWorldHint: false,
          readOnlyHint: false,
        })
        expect(updateGlobalTool.inputSchema.properties.slug.type).toBe('string')
        expect(updateGlobalTool.inputSchema.properties.slug.enum).toBeUndefined()
        expect(updateGlobalTool.inputSchema.properties.slug.description).toBe('The target slug.')
        expect(updateGlobalTool.inputSchema.properties.select).toBeDefined()
        expect(updateGlobalTool.inputSchema.properties.select.type).toBe('object')
        expect(updateGlobalTool.inputSchema.properties.select.description).toContain(
          "Optional: define exactly which fields you'd like to return in the response",
        )
        expect(updateGlobalTool.inputSchema.properties.showHiddenFields).toBeUndefined()

        const findGlobalVersionsTool = toolsResponse.tools.find(
          (t: any) => t.name === 'findGlobalVersions',
        )
        expect(findGlobalVersionsTool).toBeDefined()
        expect(findGlobalVersionsTool.annotations).toMatchObject({
          title: 'Find Global Versions',
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
          readOnlyHint: true,
        })
        const restoreGlobalVersionTool = toolsResponse.tools.find(
          (t: any) => t.name === 'restoreGlobalVersion',
        )
        expect(restoreGlobalVersionTool).toBeDefined()
        expect(restoreGlobalVersionTool.annotations).toMatchObject({
          title: 'Restore Global Version',
          destructiveHint: true,
          idempotentHint: false,
          openWorldHint: false,
          readOnlyHint: false,
        })
      })
      it('should list updateDocument when API key permits update and include select schema', async ({
        mcp,
        getApiKey,
      }) => {
        const apiKey = await getApiKey()
        const client = await mcp.connect(apiKey)
        const toolsResponse = await client.listTools()
        const updateToolSchema = toolsResponse.tools.find((t: any) => t.name === 'updateDocument')
        expect(updateToolSchema).toBeDefined()
        expect(updateToolSchema.inputSchema.properties.select).toBeDefined()
        expect(updateToolSchema.inputSchema.properties.select.type).toBe('object')
        expect(updateToolSchema.inputSchema.properties.select.description).toContain(
          "Optional: define exactly which fields you'd like to return in the response",
        )
        expect(updateToolSchema.inputSchema.properties.publishAllLocales).toBeDefined()
        expect(updateToolSchema.inputSchema.properties.publishAllLocales.type).toBe('boolean')
        expect(updateToolSchema.inputSchema.properties.file).toBeDefined()
        expect(updateToolSchema.inputSchema.properties.filePath).toBeUndefined()
        expect(updateToolSchema.inputSchema.properties.overwriteExistingFiles).toBeUndefined()
        expect(updateToolSchema.inputSchema.properties.showHiddenFields).toBeUndefined()
      })
    })
    test.describe('Prompts', () => {
      it('should get echo prompt', async ({ mcp, getApiKey, payload, userId }) => {
        const apiKey = await getApiKey()
        const client = await mcp.connect(apiKey)
        const promptResponse = await client.getPrompt({
          name: 'echo',
          arguments: {
            message: 'Hello, world!',
          },
        })
        expect(promptResponse).toBeDefined()
        expect(promptResponse.messages).toHaveLength(2)
        expect(promptResponse.messages[0].content.type).toBe('text')
        expect(promptResponse.messages[0].content.text).toContain(
          'This prompt was sent: Hello, world!',
        )
        expect(promptResponse.messages[1].content.type).toBe('text')
        expect(promptResponse.messages[1].content.text).toContain(
          `This prompt was sent by userId: ${userId}`,
        )
        const { docs } = await payload.find({
          collection: 'modified-prompts',
          where: {
            user: {
              equals: userId,
            },
          },
          overrideAccess: true,
        })
        const modifiedPrompt = docs?.[0]
        expect(modifiedPrompt?.original).toBe('Hello, world!')
        expect(modifiedPrompt?.modified).toBe('This prompt was sent: Hello, world!')
        // @ts-expect-error - doc.user is a string | User
        expect(modifiedPrompt?.user?.id).toBe(userId)
      })
    })
    test.describe('Resources', () => {
      it('should read the data resource', async ({ mcp, getApiKey, payload, userId }) => {
        const apiKey = await getApiKey()
        const client = await mcp.connect(apiKey)
        const resourceResponse = await client.readResource({
          uri: 'data://app',
        })
        expect(resourceResponse).toBeDefined()
        expect(resourceResponse.contents).toHaveLength(2)
        expect(resourceResponse.contents[0].uri).toBe('data://app')
        expect(resourceResponse.contents[0].text).toContain('My special data.')
        expect(resourceResponse.contents[1].text).toContain(`This was requested by user: ${userId}`)
        const { docs } = await payload.find({
          collection: 'returned-resources',
          where: {
            user: {
              equals: userId,
            },
          },
          overrideAccess: true,
        })
        const returnedResource = docs?.[0]
        expect(returnedResource?.uri).toBe('data://app')
        expect(returnedResource?.content).toBe('My special data.')
        // @ts-expect-error - doc.user is a string | User
        expect(returnedResource?.user?.id).toBe(userId)
      })
      it('should read the dataByID resource', async ({ mcp, getApiKey, payload, userId }) => {
        const apiKey = await getApiKey()
        const client = await mcp.connect(apiKey)
        const resourceResponse = await client.readResource({
          uri: 'data://app/1',
        })
        expect(resourceResponse).toBeDefined()
        expect(resourceResponse.contents).toHaveLength(2)
        expect(resourceResponse.contents[0].uri).toBe('data://app/1')
        expect(resourceResponse.contents[0].text).toContain('My special data for ID: 1')
        expect(resourceResponse.contents[1].text).toContain(`This was requested by user: ${userId}`)
        const { docs } = await payload.find({
          collection: 'returned-resources',
          where: {
            user: {
              equals: userId,
            },
          },
          overrideAccess: true,
        })
        const returnedResource = docs?.[0]
        expect(returnedResource?.uri).toBe('data://app/1')
        expect(returnedResource?.content).toBe('My special data for ID: 1')
        // @ts-expect-error - doc.user is a string | User
        expect(returnedResource?.user?.id).toBe(userId)
      })
    })
    test.describe('Custom MCP Tools', () => {
      it('should call diceRoll', async ({ mcp, getApiKey, payload, userId }) => {
        const apiKey = await getApiKey()
        const client = await mcp.connect(apiKey)
        const callResponse = await client.callTool({
          arguments: {
            sides: 6,
          },
          name: 'diceRoll',
        })
        expect(callResponse).toBeDefined()
        expect(callResponse.content).toHaveLength(1)
        expect(callResponse.content[0].type).toBe('text')
        expect(callResponse.content[0].text).toContain('**Sides:** 6')
        expect(callResponse.content[0].text).toContain('**Result:**')
        expect(callResponse.content[0].text).toContain('🎲 You rolled a **')
        expect(callResponse.content[0].text).toContain('** on a 6-sided die!')
        const { docs } = await payload.find({
          collection: 'rolls',
          where: {
            user: {
              equals: userId,
            },
          },
          overrideAccess: true,
        })
        const roll = docs?.[0]
        expect(roll?.sides).toBe(6)
        expect(roll?.result).toBeDefined()
        // @ts-expect-error - doc.user is a string | User
        expect(roll?.user?.id).toBe(userId)
      })
      it('should return structuredContent changed by overrides and hooks', async ({
        mcp,
        getApiKey,
      }) => {
        const apiKey = await getApiKey()
        const client = await mcp.connect(apiKey)
        // The SDK client validates structuredContent only for tools it has listed
        await client.listTools()
        const callResponse = await client.callTool({
          arguments: {
            sides: 6,
          },
          name: 'scoredRoll',
        })
        expect(callResponse.isError).not.toBe(true)
        expect(getToolText(callResponse)).toBe('hook replaced the text')
        // The SDK client validates against the advertised schema, which must allow the extra key
        expect(callResponse.structuredContent).toEqual({ result: 1, rolledBy: 'hook', sides: 1 })
      })
      it('should fail output validation when overrides drop structuredContent', async ({
        mcp,
        getApiKey,
      }) => {
        const apiKey = await getApiKey()
        const client = await mcp.connect(apiKey)
        const callResponse = await client.callTool({
          arguments: {
            sides: 3,
          },
          name: 'scoredRoll',
        })
        expect(callResponse.isError).toBe(true)
        expect(getToolText(callResponse)).toContain('Output validation error')
      })
    })
    test.describe('Collections', () => {
      const createdMediaIDs: Array<number | string> = []
      const createdPostIDs: Array<number | string> = []
      const uploadServers: TestFileServer[] = []

      test.afterEach(async ({ payload }) => {
        await Promise.all(uploadServers.map(({ close }) => close()))
        uploadServers.length = 0

        for (const id of createdMediaIDs) {
          await payload.delete({ collection: 'media', id, overrideAccess: true })
        }
        createdMediaIDs.length = 0

        for (const id of createdPostIDs) {
          await payload.delete({ collection: 'posts', id, overrideAccess: true })
        }
        createdPostIDs.length = 0
      })
      it('getCollectionSchema returns collection fields for createDocuments', async ({
        mcp,
        getApiKey,
      }) => {
        const apiKey = await getApiKey()
        const client = await mcp.connect(apiKey)
        const schemaResponse = await client.callTool({
          arguments: {
            slug: 'posts',
          },
          name: 'getCollectionSchema',
        })
        const schema = getToolDoc<JsonSchemaType>(schemaResponse)
        expect(schema.properties?.title).toBeDefined()
        expect(schema.properties?.content).toBeDefined()
        expect(schema.properties?._status?.enum).toEqual(['draft', 'published'])
        expect(schema.properties?.badProperty).toBeUndefined()
      })
      it('getCollectionSchema describes per-locale row ids for localized arrays and blocks', async ({
        mcp,
        getApiKey,
      }) => {
        const apiKey = await getApiKey()
        const client = await mcp.connect(apiKey)
        const schemaResponse = await client.callTool({
          arguments: {
            slug: 'field-types',
          },
          name: 'getCollectionSchema',
        })
        const schema = getToolDoc<Record<string, unknown>>(schemaResponse)
        const defs = (schema.$defs ?? {}) as Record<string, Record<string, unknown>>
        const resolveNode = (node: unknown): Record<string, unknown> | undefined => {
          if (!node || typeof node !== 'object') {
            return undefined
          }
          const obj = node as Record<string, unknown>
          if (typeof obj.$ref === 'string' && obj.$ref.startsWith('#/$defs/')) {
            return defs[obj.$ref.slice('#/$defs/'.length)]
          }
          return obj
        }

        const props = schema.properties as Record<string, Record<string, unknown>>
        const getNestedIdNode = (field: Record<string, unknown> | undefined) => {
          const items = field?.items as Record<string, unknown> | undefined
          const itemProps = items?.properties as Record<string, unknown> | undefined
          return resolveNode(itemProps?.id)
        }
        const getFirstBlockIdNode = (field: Record<string, unknown> | undefined) => {
          const items = field?.items as Record<string, unknown> | undefined
          const oneOf = items?.oneOf as undefined | unknown[]
          const firstBlock = resolveNode(oneOf?.[0])
          const blockProps = firstBlock?.properties as Record<string, unknown> | undefined
          return resolveNode(blockProps?.id)
        }

        const nonLocalizedArrayId = getNestedIdNode(props.arrayField)
        const localizedArrayId = getNestedIdNode(props.localizedArrayField)
        const localizedBlockId = getFirstBlockIdNode(props.localizedBlocksField)

        expect(nonLocalizedArrayId?.description).toBeUndefined()
        expect(localizedArrayId?.description).toContain('Row IDs belong to one locale.')
        expect(localizedBlockId?.description).toContain('Row IDs belong to one locale.')
      })
      it('getCollectionSchema: should hide inaccessible collection fields unless access is overridden', async ({
        mcp,
        getApiKey,
      }) => {
        const apiKey = await getApiKey()
        const client = await mcp.connect(apiKey)
        const schemaResponse = await client.callTool({
          arguments: {
            slug: 'users',
          },
          name: 'getCollectionSchema',
        })
        const schema = getToolDoc<JsonSchemaType>(schemaResponse)
        expect(schema.properties?.email).toBeDefined()
        expect(schema.properties?.hash).toBeUndefined()
        expect(schema.required).not.toContain('hash')
        vi.stubEnv('NODE_ENV', 'development')
        const overrideClient = await mcp.connect(apiKey, { overrideAccess: true })
        const overrideResponse = await overrideClient.callTool({
          arguments: {
            slug: 'users',
          },
          name: 'getCollectionSchema',
        })
        const overrideSchema = getToolDoc<JsonSchemaType>(overrideResponse)
        expect(overrideSchema.properties?.hash).toBeDefined()
      })
      it('should create one document with createDocuments', async ({ mcp, getApiKey }) => {
        const apiKey = await getApiKey()
        const client = await mcp.connect(apiKey)
        const callResponse = await client.callTool({
          arguments: {
            slug: 'posts',
            documents: [
              {
                data: {
                  content: 'Content for test post.',
                  title: 'Test Post',
                },
              },
            ],
          },
          name: 'createDocuments',
        })
        expect(callResponse).toBeDefined()
        expect(callResponse.content).toHaveLength(2)
        const responseText = getToolText(callResponse)
        const overrideText = getToolText(callResponse, 1)
        expect(responseText).toContain('Created 1 of 1 documents in collection "posts".')
        expect(responseText).toContain('Results:')
        expect(responseText).toContain('```json')
        expect(responseText).not.toContain('"title":"Test Post"')
        expect(responseText).not.toContain('"content":"Content for test post."')
        expect(getToolDoc(callResponse)).toMatchObject({
          docs: [{ id: expect.anything(), index: 0 }],
          errors: [],
        })
        expect(overrideText).toContain('Override MCP response for Posts!')
      })
      it('should create a draft without required fields using createDocuments', async ({
        getApiKey,
        mcp,
      }) => {
        const apiKey = await getApiKey()
        const client = await mcp.connect(apiKey)
        const callResponse = await client.callTool({
          arguments: {
            slug: 'posts',
            documents: [{ data: { content: 'Incomplete draft' } }],
            draft: true,
            returning: true,
          },
          name: 'createDocuments',
        })

        expect(callResponse.isError).not.toBe(true)

        const createdPost = getCreatedDocument<{
          _status?: string
          content?: string
          id: number | string
        }>(callResponse)

        createdPostIDs.push(createdPost.id)

        expect(createdPost).toMatchObject({
          _status: 'draft',
          content: 'Incomplete draft',
        })
      })

      it('should create multiple documents and keep stable indexes for partial failures', async ({
        mcp,
        getApiKey,
      }) => {
        const apiKey = await getApiKey()
        const client = await mcp.connect(apiKey)
        const callResponse = await client.callTool({
          arguments: {
            slug: 'posts',
            documents: [
              { data: { content: 'First bulk content', title: 'First bulk post' } },
              { data: { content: 'Missing the required title' } },
              { data: { content: 'Third bulk content', title: 'Third bulk post' } },
            ],
          },
          name: 'createDocuments',
        })
        const result = getToolDoc<{
          docs: Array<{ id: number | string; index: number }>
          errors: Array<{ index: number; message: string }>
        }>(callResponse)

        createdPostIDs.push(...result.docs.map(({ id }) => id))

        expect(callResponse.isError).not.toBe(true)
        expect(result.docs).toEqual([
          { id: expect.anything(), index: 0 },
          { id: expect.anything(), index: 2 },
        ])
        expect(result.errors).toEqual([expect.objectContaining({ index: 1 })])
      })
      it('should create multiple upload documents with different files', async ({
        mcp,
        getApiKey,
        payload,
      }) => {
        const [png, jpeg] = await Promise.all([
          readFile(path.resolve(dirname, '../uploads/image.png')),
          readFile(path.resolve(dirname, '../uploads/image.jpg')),
        ])
        const apiKey = await getApiKey()
        const client = await mcp.connect(apiKey)
        const callResponse = await client.callTool({
          arguments: {
            slug: 'media',
            documents: [
              {
                data: { alt: 'First bulk upload' },
                file: {
                  data: png.toString('base64'),
                  mimeType: 'image/png',
                  name: 'mcp-bulk-first.png',
                  source: 'base64',
                },
              },
              {
                data: { alt: 'Second bulk upload' },
                file: {
                  data: jpeg.toString('base64'),
                  mimeType: 'image/jpeg',
                  name: 'mcp-bulk-second.jpg',
                  source: 'base64',
                },
              },
            ],
          },
          name: 'createDocuments',
        })
        const result = getToolDoc<{
          docs: Array<{ id: number | string; index: number }>
          errors: Array<{ index: number; message: string }>
        }>(callResponse)

        createdMediaIDs.push(...result.docs.map(({ id }) => id))

        const [storedPNG, storedJPEG] = await Promise.all(
          result.docs.map(({ id }) =>
            payload.findByID({ collection: 'media', id, overrideAccess: true }),
          ),
        )
        expect(result.errors).toEqual([])
        expect(storedPNG).toMatchObject({
          alt: 'First bulk upload',
          filename: 'mcp-bulk-first.png',
          filesize: png.length,
          mimeType: 'image/png',
        })
        expect(storedJPEG).toMatchObject({
          alt: 'Second bulk upload',
          filename: 'mcp-bulk-second.jpg',
          filesize: jpeg.length,
          mimeType: 'image/jpeg',
        })
      })
      it('should create an upload document from a URL', async ({ mcp, getApiKey, payload }) => {
        const image = await readFile(path.resolve(dirname, '../uploads/image.png'))
        const server = await startTestFileServer({
          contentType: 'image/png',
          data: image,
        })
        uploadServers.push(server)
        const apiKey = await getApiKey()
        const client = await mcp.connect(apiKey)
        const callResponse = await callCreateDocumentsWithOne(client, {
          arguments: {
            slug: 'media',
            data: {
              alt: 'Uploaded from a URL through MCP',
            },
            file: {
              name: 'mcp-url.png',
              source: 'externalURL',
              url: `${server.url}/image.png`,
            },
          },
        })
        const createdMedia = getCreatedDocument<{
          id: number | string
        }>(callResponse)
        createdMediaIDs.push(createdMedia.id)

        const storedMedia = await payload.findByID({
          id: createdMedia.id,
          collection: 'media',
          overrideAccess: true,
        })
        expect(storedMedia.alt).toBe('Uploaded from a URL through MCP')
        expect(storedMedia.filename).toBe('mcp-url.png')
        expect(storedMedia.mimeType).toBe('image/png')
        expect(storedMedia.filesize).toBe(image.length)
      })
      it('should replace an upload document from base64', async ({ mcp, getApiKey, payload }) => {
        const media = await payload.create({
          collection: 'media',
          data: {
            alt: 'Original asset',
          },
          filePath: path.resolve(dirname, '../uploads/image.jpg'),
          overrideAccess: true,
        })
        createdMediaIDs.push(media.id)

        const image = await readFile(path.resolve(dirname, '../uploads/image.png'))
        const apiKey = await getApiKey()
        const client = await mcp.connect(apiKey)
        await client.callTool({
          arguments: {
            slug: 'media',
            data: {
              alt: 'Replaced from base64 through MCP',
            },
            file: {
              data: image.toString('base64'),
              mimeType: 'image/png',
              name: 'mcp-replacement.png',
              source: 'base64',
            },
            id: media.id,
          },
          name: 'updateDocument',
        })
        const storedMedia = await payload.findByID({
          id: media.id,
          collection: 'media',
          overrideAccess: true,
        })
        expect(storedMedia.alt).toBe('Replaced from base64 through MCP')
        expect(storedMedia.filename).toBe('mcp-replacement.png')
        expect(storedMedia.mimeType).toBe('image/png')
        expect(storedMedia.filesize).toBe(image.length)
      })
      it('should create and update uploads without sending file bytes through MCP', async ({
        mcp,
        getApiKey,
        payload,
        restClient,
      }) => {
        const apiKey = await getApiKey()
        const client = await mcp.connect(apiKey)
        const file = await readFile(new URL('../uploads/image.png', import.meta.url))
        const upload = async (filename: string) => {
          const response = await client.callTool({
            arguments: {
              slug: 'media',
              filename,
              filesize: file.length,
              mimeType: 'image/png',
            },
            name: 'getUploadInstructions',
          })
          const instructions = getToolDoc<UploadInstructions>(response)
          expect(instructions.file.uploadReference.uploadId).toBeTruthy()
          if (instructions.type !== 'http') {
            throw new Error('Expected HTTP upload instructions')
          }
          const uploadPath = new URL(
            instructions.request.url,
            restClient.serverURL,
          ).pathname.replace(payload.config.routes.api, '') as `/${string}`
          const uploadResponse = await restClient.PUT(uploadPath, {
            body: file,
            headers: instructions.request.headers,
          })
          expect(uploadResponse.status).toBe(204)
          return { file: instructions.file, source: 'uploadReference' as const }
        }
        let id: number | string | undefined
        try {
          const createResponse = await callCreateDocumentsWithOne(client, {
            arguments: {
              slug: 'media',
              data: { alt: 'Created through MCP' },
              file: await upload('mcp-created.png'),
            },
          })
          const created = getCreatedDocument<{
            alt: string
            filename: string
            id: number | string
            width: number
          }>(createResponse)
          id = created.id
          expect(created.alt).toBe('Created through MCP')
          expect(created.filename).toBe('mcp-created.png')
          expect(created.width).toBeGreaterThan(0)
          const updateResponse = await client.callTool({
            arguments: {
              slug: 'media',
              data: { alt: 'Updated through MCP' },
              file: await upload('mcp-updated.png'),
              id,
              returning: true,
            },
            name: 'updateDocument',
          })
          const updated = getToolDoc<{
            alt: string
            filename: string
          }>(updateResponse)
          expect(updated.alt).toBe('Updated through MCP')
          expect(updated.filename).toBe('mcp-updated.png')
        } finally {
          if (id !== undefined) {
            await payload.delete({ id, collection: 'media', overrideAccess: true })
          }
        }
      })
      it('should return named upload instructions for provider-specific uploaders', async ({
        mcp,
        getApiKey,
      }) => {
        const apiKey = await getApiKey()
        const client = await mcp.connect(apiKey)
        const response = await client.callTool({
          arguments: {
            slug: 'dispatch-media',
            filename: 'provider.png',
            filesize: 123,
            mimeType: 'image/png',
          },
          name: 'getUploadInstructions',
        })
        const instructions = getToolDoc<UploadInstructions>(response)
        expect(instructions).toMatchObject({
          data: { token: 'test-token' },
          name: 'uploadToTestProvider',
          type: 'dispatch',
        })
        expect(response.content[0].text).toContain('Call "uploadToTestProvider" with file and data')
        expect(response.content[0].text).toContain(
          '{ source: "uploadReference", file: instructions.file }',
        )
        await expect(
          client.callTool({ arguments: {}, name: 'uploadToTestProvider' }),
        ).rejects.toThrow()
      })
      it('should create a published document from data._status', async ({
        mcp,
        getApiKey,
        payload,
      }) => {
        const apiKey = await getApiKey()
        const client = await mcp.connect(apiKey)
        const callResponse = await callCreateDocumentsWithOne(client, {
          arguments: {
            slug: 'posts',
            data: {
              _status: 'published',
              title: 'Published through MCP',
            },
            draft: false,
            locale: 'en',
          },
        })
        const createdPost = getCreatedDocument<{
          id: number | string
        }>(callResponse)
        createdPostIDs.push(createdPost.id)

        const storedPost = await payload.findByID({
          id: createdPost.id,
          collection: 'posts',
          draft: false,
          locale: 'all',
          overrideAccess: true,
        })
        expect(storedPost._status).toMatchObject({ en: 'published' })
      })
      it('should call createDocuments with select to limit returned fields', async ({
        mcp,
        getApiKey,
      }) => {
        const apiKey = await getApiKey()
        const client = await mcp.connect(apiKey)

        const invalidResponse = await client.callTool({
          arguments: {
            slug: 'posts',
            documents: [{ data: { title: 'Invalid select create' } }],
            select: { title: true },
          },
          name: 'createDocuments',
        })

        expect(invalidResponse.isError).toBe(true)
        expect(getToolText(invalidResponse)).toContain('select requires returning to be true.')

        const callResponse = await callCreateDocumentsWithOne(client, {
          arguments: {
            slug: 'posts',
            data: {
              content: 'Content should be omitted',
              title: 'Select Create Post',
            },
            select: { title: true },
            returning: true,
          },
        })
        expect(callResponse).toBeDefined()
        expect(callResponse.content[0].text).toContain('"title":"Select Create Post"')
        expect(callResponse.content[0].text).not.toContain('Content should be omitted')
      })
      it('should return upload requirements from getCollectionSchema', async ({
        mcp,
        getApiKey,
      }) => {
        const apiKey = await getApiKey()
        const client = await mcp.connect(apiKey)
        const callResponse = await client.callTool({
          arguments: {
            slug: 'media',
          },
          name: 'getCollectionSchema',
        })
        expect(callResponse.structuredContent?.upload).toMatchObject({
          enabled: true,
          filesRequiredOnCreate: true,
          mimeTypes: ['*/*'],
          sources: ['externalURL', 'base64', 'uploadReference'],
        })
      })
      it('should create an upload document from base64', async ({ mcp, getApiKey, payload }) => {
        const image = await readFile(path.resolve(dirname, '../uploads/image.png'))
        const apiKey = await getApiKey()
        const client = await mcp.connect(apiKey)
        const callResponse = await callCreateDocumentsWithOne(client, {
          arguments: {
            slug: 'media',
            data: {
              alt: 'Uploaded from base64 through MCP',
            },
            file: {
              data: image.toString('base64'),
              mimeType: 'image/png',
              name: 'mcp-base64.png',
              source: 'base64',
            },
          },
        })
        const createdMedia = getCreatedDocument<{
          id: number | string
        }>(callResponse)
        createdMediaIDs.push(createdMedia.id)

        const storedMedia = await payload.findByID({
          id: createdMedia.id,
          collection: 'media',
          overrideAccess: true,
        })
        expect(storedMedia.alt).toBe('Uploaded from base64 through MCP')
        expect(storedMedia.filename).toBe('mcp-base64.png')
        expect(storedMedia.mimeType).toBe('image/png')
        expect(storedMedia.filesize).toBe(image.length)
      })
      it('should call findDocuments', async ({ mcp, getApiKey, payload }) => {
        const post = await payload.create({
          collection: 'posts',
          data: {
            content: 'Content for test post.',
            title: 'Test Post for Finding',
          },
          overrideAccess: true,
        })
        createdPostIDs.push(post.id)

        const apiKey = await getApiKey()
        const client = await mcp.connect(apiKey)
        const callResponse = await client.callTool({
          arguments: {
            slug: 'posts',
            limit: 1,
            page: 1,
            where: { title: { contains: 'Test Post for Finding' } },
          },
          name: 'findDocuments',
        })
        expect(callResponse).toBeDefined()
        expect(callResponse.content).toHaveLength(2)
        expect(callResponse.content[0].type).toBe('text')
        expect(callResponse.content[0].text).toContain('Collection: "posts"')
        expect(callResponse.content[0].text).toContain('Total: 1 documents')
        expect(callResponse.content[0].text).toContain('Page: 1 of 1')
        expect(callResponse.content[0].text).toContain('```json')
        expect(callResponse.content[0].text).toContain('"content":"Content for test post."')
        expect(callResponse.content[1].type).toBe('text')
        expect(callResponse.content[1].text).toContain('Override MCP response for Posts!')
      })
      it('should call findDocuments with select and return only requested fields', async ({
        mcp,
        getApiKey,
        payload,
      }) => {
        await payload.create({
          collection: 'posts',
          data: {
            content: 'Content that should be omitted',
            title: 'Select Test Post',
          },
          overrideAccess: true,
        })
        const apiKey = await getApiKey()
        const client = await mcp.connect(apiKey)
        const callResponse = await client.callTool({
          arguments: {
            slug: 'posts',
            limit: 1,
            page: 1,
            select: { title: true },
            where: { title: { contains: 'Select Test Post' } },
          },
          name: 'findDocuments',
        })
        expect(callResponse).toBeDefined()
        expect(callResponse.content).toHaveLength(2)
        const responseText: string = callResponse.content[0].text
        expect(responseText).toContain('Collection: "posts"')
        expect(responseText).toContain('"title":"Select Test Post (MCP Hook Override)"')
        expect(responseText).not.toContain('"content": "Content that should be omitted"')
      })
      it('should call countDocuments', async ({ mcp, getApiKey, payload }) => {
        const product = await payload.create({
          collection: 'products',
          data: {
            price: 25,
            title: 'Countable Product',
          },
          overrideAccess: true,
        })
        const apiKey = await getApiKey()
        const client = await mcp.connect(apiKey)
        const callResponse = await client.callTool({
          arguments: {
            slug: 'products',
            locale: 'en',
            where: {
              title: {
                equals: 'Countable Product',
              },
            },
          },
          name: 'countDocuments',
        })
        const result = getToolDoc<{
          totalDocs: number
        }>(callResponse)
        expect(result.totalDocs).toBeGreaterThanOrEqual(1)
        await payload.delete({ id: product.id, collection: 'products', overrideAccess: true })
      })
      it('should call duplicateDocument', async ({ mcp, getApiKey, payload }) => {
        const product = await payload.create({
          collection: 'products',
          data: {
            price: 35,
            title: 'Original Product',
          },
          overrideAccess: true,
        })
        const apiKey = await getApiKey()
        const client = await mcp.connect(apiKey)
        const callResponse = await client.callTool({
          arguments: {
            slug: 'products',
            id: product.id,
            data: {
              title: 'Duplicated Product',
            },
          },
          name: 'duplicateDocument',
        })
        const duplicated = getToolDoc<{
          id: number | string
          title: string
        }>(callResponse)
        expect(duplicated.id).toBeDefined()
        expect(duplicated.id).not.toBe(product.id)
        expect(duplicated.title).toBe('Duplicated Product')
        await payload.delete({ id: duplicated.id, collection: 'products', overrideAccess: true })
        await payload.delete({ id: product.id, collection: 'products', overrideAccess: true })
      })
      it('should not enable duplicateDocument for auth collections by default', async ({
        mcp,
        getApiKey,
        payload,
        userId,
      }) => {
        const plugin = payload.config.plugins.find(
          (plugin) => plugin.slug === '@payloadcms/plugin-mcp',
        ) as any
        const userDuplicateItem = plugin.sanitizedOptions.items.find(
          (item: any) =>
            item.type === 'collectionTool' &&
            item.collectionSlug === 'users' &&
            item.configKey === 'duplicate',
        )
        expect(userDuplicateItem).toBeUndefined()
        const apiKey = await getApiKey()
        const client = await mcp.connect(apiKey)
        const callResponse = await client.callTool({
          arguments: {
            slug: 'users',
            data: {
              email: 'duplicated-user@example.com',
            },
            id: userId,
          },
          name: 'duplicateDocument',
        })
        expect(callResponse.isError).toBe(true)
        expect(getToolText(callResponse)).toContain(
          'MCP access to "duplicateDocument" is not enabled for collection "users"',
        )
      })
      it('should call findDistinct', async ({ mcp, getApiKey, payload }) => {
        const product = await payload.create({
          collection: 'products',
          data: {
            price: 45,
            title: 'Distinct Product',
          },
          overrideAccess: true,
        })
        const apiKey = await getApiKey()
        const client = await mcp.connect(apiKey)
        const callResponse = await client.callTool({
          arguments: {
            slug: 'products',
            field: 'title',
          },
          name: 'findDistinct',
        })
        const result = getToolDoc<{
          values: Array<{
            title: string
          }>
        }>(callResponse)
        expect(result.values.some((value) => value.title === 'Distinct Product')).toBe(true)
        await payload.delete({ id: product.id, collection: 'products', overrideAccess: true })
      })
      it('should call collection version tools', async ({ mcp, getApiKey, payload }) => {
        const post = await payload.create({
          collection: 'posts',
          data: {
            content: 'Initial version content',
            title: 'Versioned Post',
          },
          overrideAccess: true,
        })
        await payload.update({
          id: post.id,
          collection: 'posts',
          data: {
            title: 'Versioned Post Updated',
          },
          overrideAccess: true,
        })
        const versions = await payload.findVersions({
          collection: 'posts',
          limit: 1,
          sort: '-updatedAt',
          where: {
            parent: {
              equals: post.id,
            },
          },
          overrideAccess: true,
        })
        const versionID = String(versions.docs[0]!.id)
        const apiKey = await getApiKey()
        const client = await mcp.connect(apiKey)
        const countResponse = await client.callTool({
          arguments: {
            slug: 'posts',
            where: {
              parent: {
                equals: post.id,
              },
            },
          },
          name: 'countVersions',
        })
        const countResult = getToolDoc<{
          totalDocs: number
        }>(countResponse)
        expect(countResult.totalDocs).toBeGreaterThanOrEqual(1)
        const findResponse = await client.callTool({
          arguments: {
            slug: 'posts',
            limit: 1,
            where: {
              parent: {
                equals: post.id,
              },
            },
          },
          name: 'findVersions',
        })
        const findResult = getToolDoc<{
          docs: Array<{
            id: number | string
          }>
        }>(findResponse)
        expect(findResult.docs).toHaveLength(1)
        const findByIDResponse = await client.callTool({
          arguments: {
            slug: 'posts',
            id: versionID,
          },
          name: 'findVersionByID',
        })
        const version = getToolDoc<{
          id: number | string
          version: {
            title: string
          }
        }>(findByIDResponse)
        expect(String(version.id)).toBe(versionID)
        expect(version.version.title).toContain('Versioned Post')
        const restoreResponse = await client.callTool({
          arguments: {
            slug: 'posts',
            id: versionID,
          },
          name: 'restoreVersion',
        })
        const restored = getToolDoc<{
          id: number | string
        }>(restoreResponse)
        expect(restored.id).toBe(post.id)
        await payload.delete({ id: post.id, collection: 'posts', overrideAccess: true })
      })
      it('should pass populate, joins, trash, and pagination to findDocuments list queries', async ({
        mcp,
        getApiKey,
        payload,
        userId,
      }) => {
        const post = await payload.create({
          collection: 'posts',
          data: {
            author: userId,
            content: 'Find options pass-through content',
            title: 'Find Options Pass Through',
          },
          overrideAccess: true,
        })
        const apiKey = await getApiKey()
        const client = await mcp.connect(apiKey)
        const findSpy = vi.spyOn(payload, 'find')
        try {
          const callResponse = await client.callTool({
            arguments: {
              slug: 'posts',
              joins: false,
              limit: 1,
              page: 1,
              pagination: false,
              populate: { users: { email: true } },
              trash: true,
              where: { title: { equals: 'Find Options Pass Through' } },
            },
            name: 'findDocuments',
          })
          expect(callResponse).toBeDefined()
          expect(findSpy).toHaveBeenCalledWith(
            expect.objectContaining({
              collection: 'posts',
              joins: false,
              pagination: false,
              populate: { users: { email: true } },
              trash: true,
            }),
          )
        } finally {
          findSpy.mockRestore()
          await payload.delete({ id: post.id, collection: 'posts', overrideAccess: true })
        }
      })
      it('should pass populate, joins, and trash to findDocuments ID queries', async ({
        mcp,
        getApiKey,
        payload,
        userId,
      }) => {
        const post = await payload.create({
          collection: 'posts',
          data: {
            author: userId,
            content: 'Find by ID options pass-through content',
            title: 'Find By ID Options Pass Through',
          },
          overrideAccess: true,
        })
        const apiKey = await getApiKey()
        const client = await mcp.connect(apiKey)
        const findByIDSpy = vi.spyOn(payload, 'findByID')
        try {
          const callResponse = await client.callTool({
            arguments: {
              slug: 'posts',
              id: post.id,
              joins: false,
              populate: { users: { email: true } },
              trash: true,
            },
            name: 'findDocuments',
          })
          expect(callResponse).toBeDefined()
          expect(findByIDSpy).toHaveBeenCalledWith(
            expect.objectContaining({
              collection: 'posts',
              id: post.id,
              joins: false,
              populate: { users: { email: true } },
              trash: true,
            }),
          )
        } finally {
          findByIDSpy.mockRestore()
          await payload.delete({ id: post.id, collection: 'posts', overrideAccess: true })
        }
      })
      it('should call updateDocument', async ({ mcp, getApiKey, payload }) => {
        const post = await payload.create({
          collection: 'posts',
          data: {
            content: 'Content for test post to update.',
            title: 'Test Post for Updating',
          },
          overrideAccess: true,
        })
        const apiKey = await getApiKey()
        const client = await mcp.connect(apiKey)
        const callResponse = await client.callTool({
          arguments: {
            slug: 'posts',
            id: post.id,
            data: {
              content: 'Updated content for test post to update.',
            },
          },
          name: 'updateDocument',
        })
        expect(callResponse).toBeDefined()
        expect(callResponse.content).toHaveLength(2)
        expect(callResponse.content[0].type).toBe('text')
        expect(callResponse.content[0].text).toContain(
          'Document updated successfully in collection "posts"!',
        )
        expect(callResponse.content[0].text).toContain('Result:')
        expect(callResponse.content[0].text).toContain('```json')
        expect(callResponse.content[0].text).not.toContain(
          '"content":"Updated content for test post to update."',
        )
        expect(getToolDoc(callResponse)).toEqual({ id: post.id })
      })

      it('should normalize string document IDs to the configured ID type', async ({
        getApiKey,
        mcp,
        payload,
      }) => {
        const page = await payload.create({
          collection: 'pages',
          data: { title: 'Numeric ID' },
          overrideAccess: true,
        })

        try {
          const apiKey = await getApiKey()
          const client = await mcp.connect(apiKey)
          const callResponse = await client.callTool({
            arguments: {
              slug: 'pages',
              id: String(page.id),
              data: { title: 'Updated' },
            },
            name: 'updateDocument',
          })
          const updatedPage = await payload.findByID({
            id: page.id,
            collection: 'pages',
            overrideAccess: true,
          })

          expect(callResponse.isError).not.toBe(true)
          expect(updatedPage.title).toBe('Updated')
        } finally {
          await payload.delete({ id: page.id, collection: 'pages', overrideAccess: true })
        }
      })
      it('should forward publishAllLocales when updating a document', async ({
        mcp,
        getApiKey,
        payload,
      }) => {
        const post = await payload.create({
          collection: 'posts',
          data: {
            title: 'English draft title',
          },
          draft: true,
          locale: 'en',
          overrideAccess: true,
        })
        try {
          await payload.update({
            id: post.id,
            collection: 'posts',
            data: { title: 'Spanish draft title' },
            draft: true,
            locale: 'es',
            overrideAccess: true,
          })
          const apiKey = await getApiKey()
          const client = await mcp.connect(apiKey)
          const callResponse = await client.callTool({
            arguments: {
              slug: 'posts',
              id: post.id,
              data: {
                _status: 'published',
                title: 'Published English title',
              },
              draft: false,
              locale: 'en',
              publishAllLocales: false,
            },
            name: 'updateDocument',
          })
          const publishedPost = await payload.findByID({
            id: post.id,
            collection: 'posts',
            draft: false,
            locale: 'all',
            overrideAccess: true,
          })
          const spanishDraft = await payload.findByID({
            id: post.id,
            collection: 'posts',
            draft: true,
            locale: 'es',
            overrideAccess: true,
          })
          expect(callResponse).toBeDefined()
          expect(publishedPost._status).toMatchObject({ en: 'published' })
          expect(publishedPost._status).not.toMatchObject({ es: 'published' })
          expect(publishedPost._status).not.toMatchObject({ fr: 'published' })
          expect(spanishDraft.title).toBe('Spanish draft title')
          expect(spanishDraft._status).toBe('draft')
        } finally {
          await payload.delete({ collection: 'posts', id: post.id, overrideAccess: true })
        }
      })
      it('should call updateDocument with nullable union type field set to null', async ({
        mcp,
        getApiKey,
        payload,
      }) => {
        const post = await payload.create({
          collection: 'posts',
          data: {
            content: 'Content to be cleared',
            title: 'Union Type Null Test',
          },
          overrideAccess: true,
        })
        const apiKey = await getApiKey()
        const client = await mcp.connect(apiKey)
        const callResponse = await client.callTool({
          arguments: {
            slug: 'posts',
            id: post.id,
            data: {
              content: null,
            },
            returning: true,
          },
          name: 'updateDocument',
        })
        expect(callResponse).toBeDefined()
        expect(callResponse.content[0].type).toBe('text')
        expect(callResponse.content[0].text).toContain(
          'Document updated successfully in collection "posts"!',
        )
        expect(callResponse.content[0].text).toContain('"content":null')
        await payload.delete({ id: post.id, collection: 'posts', overrideAccess: true })
      })
      it('should call updateDocument with relationship union type field', async ({
        mcp,
        getApiKey,
        payload,
        userId,
      }) => {
        const post = await payload.create({
          collection: 'posts',
          data: {
            title: 'Union Type Relationship Test',
          },
          overrideAccess: true,
        })
        const apiKey = await getApiKey()
        const client = await mcp.connect(apiKey)
        const callResponse = await client.callTool({
          arguments: {
            slug: 'posts',
            id: post.id,
            data: {
              author: userId,
            },
            returning: true,
          },
          name: 'updateDocument',
        })
        expect(callResponse).toBeDefined()
        expect(callResponse.content[0].type).toBe('text')
        expect(callResponse.content[0].text).toContain(
          'Document updated successfully in collection "posts"!',
        )
        const updatedDoc = getToolDoc(callResponse)
        expect(updatedDoc.author).toBe(userId)
        await payload.delete({ id: post.id, collection: 'posts', overrideAccess: true })
      })
      it('should call updateDocument with select to limit returned fields', async ({
        mcp,
        getApiKey,
        payload,
      }) => {
        const post = await payload.create({
          collection: 'posts',
          data: {
            content: 'Original content',
            title: 'Select Update Post',
          },
          overrideAccess: true,
        })
        const apiKey = await getApiKey()
        const client = await mcp.connect(apiKey)

        const invalidResponse = await client.callTool({
          arguments: {
            slug: 'posts',
            id: post.id,
            data: { title: 'Invalid select update' },
            select: { title: true },
          },
          name: 'updateDocument',
        })

        expect(invalidResponse.isError).toBe(true)
        expect(getToolText(invalidResponse)).toContain('select requires returning to be true.')

        const callResponse = await client.callTool({
          arguments: {
            slug: 'posts',
            id: post.id,
            data: {
              content: 'Updated but should be omitted',
              title: 'Select Update Post Edited',
            },
            returning: true,
            select: { title: true },
          },
          name: 'updateDocument',
        })
        expect(callResponse).toBeDefined()
        const responseText: string = callResponse.content[0].text
        expect(responseText).toContain('"title":"Select Update Post Edited"')
        expect(responseText).not.toContain('Updated but should be omitted')
        expect(responseText).not.toContain('"content":')
      })
      it('should not update a post locked by another user unless overrideLock is true', async ({
        getApiKey,
        limitedUserId,
        mcp,
        payload,
      }) => {
        const post = await payload.create({
          collection: 'posts',
          data: { title: 'Locked Post for Updating' },
          overrideAccess: true,
        })
        onTestFinished(() =>
          payload.delete({ id: post.id, collection: 'posts', overrideAccess: true }),
        )
        // Another user has the post open in the Admin Panel
        await payload.create({
          collection: 'payload-locked-documents',
          data: {
            document: { relationTo: 'posts', value: post.id },
            user: { relationTo: 'users', value: limitedUserId },
          },
          overrideAccess: true,
        })
        const apiKey = await getApiKey()
        const client = await mcp.connect(apiKey)

        const lockedResponse = await client.callTool({
          arguments: { slug: 'posts', id: post.id, data: { title: 'Updated Through Lock' } },
          name: 'updateDocument',
        })
        expect(lockedResponse.isError).toBe(true)
        expect(getToolText(lockedResponse)).toContain('currently locked')
        const unchangedPost = await payload.findByID({
          id: post.id,
          collection: 'posts',
          overrideAccess: true,
        })
        expect(unchangedPost.title).toBe('Locked Post for Updating')

        const overrideResponse = await client.callTool({
          arguments: {
            slug: 'posts',
            id: post.id,
            data: { title: 'Updated Through Lock' },
            overrideLock: true,
          },
          name: 'updateDocument',
        })
        expect(overrideResponse.isError).not.toBe(true)
        const updatedPost = await payload.findByID({
          id: post.id,
          collection: 'posts',
          overrideAccess: true,
        })
        expect(updatedPost.title).toBe('Updated Through Lock')
      })
      it('should not delete a post locked by another user unless overrideLock is true', async ({
        getApiKey,
        limitedUserId,
        mcp,
        payload,
      }) => {
        const post = await payload.create({
          collection: 'posts',
          data: { title: 'Locked Post for Deleting' },
          overrideAccess: true,
        })
        // Another user has the post open in the Admin Panel
        await payload.create({
          collection: 'payload-locked-documents',
          data: {
            document: { relationTo: 'posts', value: post.id },
            user: { relationTo: 'users', value: limitedUserId },
          },
          overrideAccess: true,
        })
        const apiKey = await getApiKey()
        const client = await mcp.connect(apiKey)

        const lockedResponse = await client.callTool({
          arguments: { slug: 'posts', id: post.id },
          name: 'deleteDocuments',
        })
        expect(getToolText(lockedResponse)).toContain('currently locked')
        const { totalDocs: remainingPosts } = await payload.count({
          collection: 'posts',
          overrideAccess: true,
          where: { id: { equals: post.id } },
        })
        expect(remainingPosts).toBe(1)

        const overrideResponse = await client.callTool({
          arguments: { slug: 'posts', id: post.id, overrideLock: true },
          name: 'deleteDocuments',
        })
        expect(getToolText(overrideResponse)).toContain('Document deleted successfully')
        const { totalDocs: postsAfterDelete } = await payload.count({
          collection: 'posts',
          overrideAccess: true,
          where: { id: { equals: post.id } },
        })
        expect(postsAfterDelete).toBe(0)
      })
      it('should call deleteDocuments', async ({ mcp, getApiKey, payload }) => {
        const post = await payload.create({
          collection: 'posts',
          data: {
            content: 'Content for test post to delete.',
            title: 'Test Post for Deleting',
          },
          overrideAccess: true,
        })
        const apiKey = await getApiKey()
        const client = await mcp.connect(apiKey)
        const callResponse = await client.callTool({
          arguments: {
            slug: 'posts',
            id: post.id,
          },
          name: 'deleteDocuments',
        })
        expect(callResponse).toBeDefined()
        expect(callResponse.content).toHaveLength(2)
        expect(callResponse.content[0].type).toBe('text')
        expect(callResponse.content[0].text).toContain(
          'Document deleted successfully from collection "posts"!',
        )
        expect(callResponse.content[0].text).toContain('Deleted document:')
        expect(callResponse.content[0].text).toContain('```json')
        expect(callResponse.content[0].text).toContain(
          '"content":"Content for test post to delete."',
        )
      })
      it('should pass trash to deleteDocuments', async ({ mcp, getApiKey, payload }) => {
        const post = await payload.create({
          collection: 'posts',
          data: {
            content: 'Content for trash delete.',
            title: 'Trash Delete Post',
          },
          overrideAccess: true,
        })
        const apiKey = await getApiKey()
        const client = await mcp.connect(apiKey)
        const deleteSpy = vi.spyOn(payload, 'delete')
        try {
          const callResponse = await client.callTool({
            arguments: {
              slug: 'posts',
              id: post.id,
              trash: true,
            },
            name: 'deleteDocuments',
          })
          expect(callResponse.content[0].text).toContain(
            'Document deleted successfully from collection "posts"!',
          )
          expect(deleteSpy).toHaveBeenCalledWith(
            expect.objectContaining({
              id: post.id,
              collection: 'posts',
              trash: true,
            }),
          )
        } finally {
          deleteSpy.mockRestore()
        }
      })
      it('should set isError when a bulk deleteDocuments result has errors', async ({
        mcp,
        getApiKey,
        payload,
      }) => {
        const post = await payload.create({
          collection: 'posts',
          data: { content: 'Bulk delete partial', title: 'Bulk Delete Partial' },
          overrideAccess: true,
        })
        const client = await mcp.connect(await getApiKey())
        // One document deleted, one refused (as a beforeDelete hook or an access rule would refuse it)
        const deleteSpy = vi.spyOn(payload, 'delete').mockResolvedValueOnce({
          docs: [{ id: post.id }],
          errors: [{ id: 'refused-id', message: 'Refused by a beforeDelete hook' }],
        } as never)
        try {
          const callResponse = await client.callTool({
            arguments: { slug: 'posts', where: { title: { equals: 'Bulk Delete Partial' } } },
            name: 'deleteDocuments',
          })
          expect(callResponse.content[0].text).toContain('Errors: 1')
          expect(callResponse.isError).toBe(true)
        } finally {
          deleteSpy.mockRestore()
          await payload.delete({ id: post.id, collection: 'posts', overrideAccess: true })
        }
      })
      it('should set isError when deleteDocuments throws', async ({ mcp, getApiKey, payload }) => {
        const post = await payload.create({
          collection: 'posts',
          data: { content: 'Delete throws', title: 'Delete Throws' },
          overrideAccess: true,
        })
        const client = await mcp.connect(await getApiKey())
        const deleteSpy = vi
          .spyOn(payload, 'delete')
          .mockRejectedValueOnce(new Error('Refused by a beforeDelete hook'))
        try {
          const callResponse = await client.callTool({
            arguments: { slug: 'posts', id: post.id },
            name: 'deleteDocuments',
          })
          expect(callResponse.content[0].text).toContain('Error deleting document')
          expect(callResponse.isError).toBe(true)
        } finally {
          deleteSpy.mockRestore()
          await payload.delete({ id: post.id, collection: 'posts', overrideAccess: true })
        }
      })
      it('should call updateDocument with object where clause', async ({
        mcp,
        getApiKey,
        payload,
      }) => {
        const matching = await payload.create({
          collection: 'posts',
          data: {
            content: 'Original content',
            title: 'Where Object Update Match',
          },
          overrideAccess: true,
        })
        const excluded = await payload.create({
          collection: 'posts',
          data: {
            content: 'Original content',
            title: 'Where Object Update Excluded',
          },
          overrideAccess: true,
        })
        const apiKey = await getApiKey()
        const client = await mcp.connect(apiKey)
        const callResponse = await client.callTool({
          arguments: {
            slug: 'posts',
            data: {
              content: 'Updated by object where',
            },
            where: {
              and: [
                { title: { like: 'Where Object Update' } },
                { title: { not_equals: 'Where Object Update Excluded' } },
              ],
            },
          },
          name: 'updateDocument',
        })
        expect(callResponse).toBeDefined()
        expect(callResponse.content[0].type).toBe('text')
        expect(callResponse.content[0].text).toContain('Updated: 1 documents')
        expect(getToolDoc<Array<{ id: number | string }>>(callResponse)).toEqual([
          { id: matching.id },
        ])

        const untouched = await payload.findByID({
          id: excluded.id,
          collection: 'posts',
          overrideAccess: true,
        })
        expect(untouched.content).toBe('Original content')
        await payload.delete({ id: matching.id, collection: 'posts', overrideAccess: true })
        await payload.delete({ id: excluded.id, collection: 'posts', overrideAccess: true })
      })
      it('should call deleteDocuments with object where clause', async ({
        mcp,
        getApiKey,
        payload,
      }) => {
        await payload.create({
          collection: 'posts',
          data: {
            content: 'Content for object where delete.',
            title: 'Where Object Delete One',
          },
          overrideAccess: true,
        })
        await payload.create({
          collection: 'posts',
          data: {
            content: 'Content for object where delete.',
            title: 'Where Object Delete Two',
          },
          overrideAccess: true,
        })
        const apiKey = await getApiKey()
        const client = await mcp.connect(apiKey)
        const callResponse = await client.callTool({
          arguments: {
            slug: 'posts',
            where: {
              or: [
                { title: { equals: 'Where Object Delete One' } },
                { title: { equals: 'Where Object Delete Two' } },
              ],
            },
          },
          name: 'deleteDocuments',
        })
        expect(callResponse).toBeDefined()
        expect(callResponse.content[0].type).toBe('text')
        expect(callResponse.content[0].text).toContain('Deleted: 2 documents')
        expect(callResponse.content[0].text).toContain('Errors: 0')
      })
      it('should reject a where clause with an invalid operator', async ({ mcp, getApiKey }) => {
        const apiKey = await getApiKey()
        const client = await mcp.connect(apiKey)
        const callResponse = await client.callTool({
          arguments: {
            slug: 'posts',
            where: { title: { equalz: 'whatever' } },
          },
          name: 'findDocuments',
        })
        // The SDK surfaces schema validation failures as tool error results
        expect(callResponse.isError).toBe(true)
        expect(callResponse.content[0].text).toContain('Input validation error')
        expect(callResponse.content[0].text).toContain('equalz')
      })
      it('should handle point fields with object format in createDocuments', async ({
        mcp,
        getApiKey,
        payload,
      }) => {
        const apiKey = await getApiKey()
        const client = await mcp.connect(apiKey)
        const callResponse = await callCreateDocumentsWithOne(client, {
          arguments: {
            slug: 'posts',
            data: {
              content: 'Testing point field transformation',
              location: {
                latitude: 40.7128,
                longitude: -74.006,
              },
              title: 'Post with Location',
            },
          },
        })
        expect(callResponse).toBeDefined()
        expect(callResponse.content).toHaveLength(2)
        expect(callResponse.content[0].type).toBe('text')
        expect(callResponse.content[0].text).toContain('Created 1 of 1 documents')
        const createdDoc = getCreatedDocument(callResponse)
        expect(createdDoc.location).toEqual([-74.006, 40.7128])
        expect(callResponse.content[1].type).toBe('text')
        expect(callResponse.content[1].text).toContain('Override MCP response for Posts!')
        await payload.delete({ id: createdDoc.id, collection: 'posts', overrideAccess: true })
      })
      it('should handle point fields with object format in updateDocument', async ({
        mcp,
        getApiKey,
        payload,
      }) => {
        const apiKey = await getApiKey()
        const client = await mcp.connect(apiKey)
        const createdPost = await payload.create({
          collection: 'posts',
          data: {
            location: [-118.2437, 34.0522],
            title: 'Post to Update Location',
          },
          overrideAccess: true,
        })
        const callResponse = await client.callTool({
          arguments: {
            slug: 'posts',
            id: createdPost.id,
            data: {
              location: {
                latitude: 51.5074,
                longitude: -0.1278,
              },
            },
            returning: true,
          },
          name: 'updateDocument',
        })
        expect(callResponse).toBeDefined()
        expect(callResponse.content).toHaveLength(2)
        expect(callResponse.content[0].type).toBe('text')
        expect(callResponse.content[0].text).toContain('Document updated successfully')
        const updatedDoc = getToolDoc(callResponse)
        expect(updatedDoc.location).toEqual([-0.1278, 51.5074])
        expect(callResponse.content[1].type).toBe('text')
        expect(callResponse.content[1].text).toContain('Override MCP response for Posts!')
        await payload.delete({ id: createdPost.id, collection: 'posts', overrideAccess: true })
      })
    })
    test.describe('Blocks fields', () => {
      const createdPageIds: (number | string)[] = []
      it('should create a page with a block', async ({ mcp, getApiKey }) => {
        const apiKey = await getApiKey()
        const client = await mcp.connect(apiKey)
        const callResponse = await callCreateDocumentsWithOne(client, {
          arguments: {
            slug: 'pages',
            data: {
              title: 'Hero Page',
              layout: [
                {
                  blockType: 'hero',
                  heading: 'Welcome to our site',
                  subheading: 'Discover amazing things',
                },
              ],
            },
          },
        })
        expect(callResponse).toBeDefined()
        expect(callResponse.isError).toBeFalsy()
        expect(callResponse.content[0].type).toBe('text')
        expect(callResponse.content[0].text).toContain('"title":"Hero Page"')
        expect(callResponse.content[0].text).toContain('"blockType":"hero"')
        expect(callResponse.content[0].text).toContain('"heading":"Welcome to our site"')
        createdPageIds.push(getCreatedDocument(callResponse).id)
      })
      it('should create a page with multiple block types', async ({ mcp, getApiKey }) => {
        const apiKey = await getApiKey()
        const client = await mcp.connect(apiKey)
        const callResponse = await callCreateDocumentsWithOne(client, {
          arguments: {
            slug: 'pages',
            data: {
              title: 'Multi-block Page',
              layout: [
                {
                  blockType: 'hero',
                  heading: 'Page Hero',
                  subheading: 'Hero subtitle',
                },
                {
                  blockType: 'textContent',
                  body: 'This is the body text.',
                },
              ],
            },
          },
        })
        expect(callResponse).toBeDefined()
        expect(callResponse.isError).toBeFalsy()
        expect(callResponse.content[0].text).toContain('"blockType":"hero"')
        expect(callResponse.content[0].text).toContain('"blockType":"textContent"')
        expect(callResponse.content[0].text).toContain('"heading":"Page Hero"')
        expect(callResponse.content[0].text).toContain('"body":"This is the body text."')
        createdPageIds.push(getCreatedDocument(callResponse).id)
      })
      it('should update a page layout that contains blocks', async ({
        mcp,
        getApiKey,
        payload,
      }) => {
        const page = await payload.create({
          collection: 'pages',
          data: {
            title: 'Page to Update',
            layout: [],
          },
          overrideAccess: true,
        })
        createdPageIds.push(page.id)
        const apiKey = await getApiKey()
        const client = await mcp.connect(apiKey)
        const callResponse = await client.callTool({
          arguments: {
            slug: 'pages',
            id: page.id,
            data: {
              layout: [
                {
                  blockType: 'hero',
                  heading: 'Updated Hero Heading',
                },
                {
                  blockType: 'textContent',
                  body: 'Updated body text.',
                },
              ],
            },
            returning: true,
          },
          name: 'updateDocument',
        })
        expect(callResponse).toBeDefined()
        expect(callResponse.isError).toBeFalsy()
        expect(callResponse.content[0].text).toContain('"blockType":"hero"')
        expect(callResponse.content[0].text).toContain('"heading":"Updated Hero Heading"')
        expect(callResponse.content[0].text).toContain('"blockType":"textContent"')
        expect(callResponse.content[0].text).toContain('"body":"Updated body text."')
        const updatedPage = await payload.findByID({
          collection: 'pages',
          id: page.id,
          overrideAccess: true,
        })
        expect((updatedPage as any).layout).toHaveLength(2)
        expect((updatedPage as any).layout[0].blockType).toBe('hero')
        expect((updatedPage as any).layout[0].heading).toBe('Updated Hero Heading')
      })

      it('should return a concise validation error for invalid block data', async ({
        getApiKey,
        mcp,
        payload,
      }) => {
        const page = await payload.create({
          collection: 'pages',
          data: {
            title: 'Page with invalid update',
            layout: [],
          },
          overrideAccess: true,
        })

        createdPageIds.push(page.id)

        const apiKey = await getApiKey()
        const client = await mcp.connect(apiKey)
        const callResponse = await client.callTool({
          arguments: {
            slug: 'pages',
            id: page.id,
            data: {
              layout: [
                {
                  blockType: 'hero',
                  heading: 42,
                  subheading: 43,
                },
              ],
            },
          },
          name: 'updateDocument',
        })

        expect(callResponse.isError).toBe(true)
        expect((callResponse as any).structuredContent.errors).toEqual([
          {
            message: 'Invalid input: expected string, received number',
            path: 'data.layout[0].heading',
          },
          {
            message: 'Invalid input: expected string, received number',
            path: 'data.layout[0].subheading',
          },
        ])
        expect(callResponse.content[0].text).not.toContain('invalid_union')
      })
    })
    test.describe('Virtual Fields', () => {
      it('should not include virtual fields in collection schema', async ({ mcp, getApiKey }) => {
        const apiKey = await getApiKey()
        const client = await mcp.connect(apiKey)
        const schemaResponse = await client.callTool({
          arguments: {
            slug: 'posts',
          },
          name: 'getCollectionSchema',
        })
        const schema = getToolDoc<JsonSchemaType>(schemaResponse)
        expect(schema.properties?.computedTitle).toBeUndefined()
      })
      it('should ignore virtual fields when creating a post via MCP', async ({
        mcp,
        getApiKey,
        payload,
      }) => {
        const apiKey = await getApiKey()
        const client = await mcp.connect(apiKey)
        const callResponse = await callCreateDocumentsWithOne(client, {
          arguments: {
            slug: 'posts',
            data: {
              title: 'Virtual Field Create Test',
              content: 'Testing virtual field exclusion on create',
            },
          },
        })
        const text = getToolText(callResponse)
        expect(text).toContain('Created 1 of 1 documents in collection "posts".')
        expect(text).toContain('"title":"Virtual Field Create Test"')
        expect(text).not.toContain('"computedTitle"')
        const { id: createdId } = getCreatedDocument<{
          id: string
        }>(callResponse)
        if (createdId) {
          await payload.delete({ id: createdId, collection: 'posts', overrideAccess: true })
        }
      })
      it('should ignore virtual fields when updating a post via MCP', async ({
        mcp,
        getApiKey,
        payload,
      }) => {
        const post = await payload.create({
          collection: 'posts',
          data: { title: 'Virtual Field Update Test' },
          overrideAccess: true,
        })
        const apiKey = await getApiKey()
        const client = await mcp.connect(apiKey)
        const callResponse = await client.callTool({
          arguments: {
            slug: 'posts',
            id: post.id,
            data: { title: 'Virtual Field Updated Title' },
            returning: true,
          },
          name: 'updateDocument',
        })
        const text = getToolText(callResponse)
        expect(text).toContain('Document updated successfully')
        expect(text).toContain('"title":"Virtual Field Updated Title"')
        expect(text).not.toContain('"computedTitle"')
        await payload.delete({ id: post.id, collection: 'posts', overrideAccess: true })
      })
    })
    test.describe('payloadAPI context', () => {
      it('should call operations with the payloadAPI context as MCP', async ({
        mcp,
        getApiKey,
        payload,
      }) => {
        const post = await payload.create({
          collection: 'posts',
          data: {
            content: 'Content for test post.',
            title: 'Test Post for Finding',
          },
          overrideAccess: true,
        })

        onTestFinished(async () => {
          await payload.delete({ collection: 'posts', id: post.id, overrideAccess: true })
        })

        const apiKey = await getApiKey()
        const client = await mcp.connect(apiKey)
        const callResponse = await client.callTool({
          arguments: {
            slug: 'posts',
            limit: 1,
            page: 1,
            where: { title: { contains: 'Test Post for Finding' } },
          },
          name: 'findDocuments',
        })
        expect(callResponse).toBeDefined()
        expect(callResponse.content).toHaveLength(2)
        expect(callResponse.content[0].type).toBe('text')
        expect(callResponse.content[0].text).toContain(
          '"title":"Test Post for Finding (MCP Hook Override)"',
        )
      })
      it('should find site-settings global', async ({ mcp, getApiKey }) => {
        const apiKey = await getApiKey()
        const client = await mcp.connect(apiKey)
        const callResponse = await client.callTool({
          arguments: { depth: 9, slug: 'site-settings' },
          name: 'findGlobal',
        })
        expect(callResponse).toBeDefined()
        expect(callResponse.content).toBeDefined()
        expect(callResponse.content[0].type).toBe('text')
        expect(callResponse.content[0].text).toContain('Global "site-settings"')
        expect(callResponse.content[0].text).toContain('```json')
      })
      it('getGlobalSchema: should hide inaccessible global fields unless access is overridden', async ({
        mcp,
        getApiKey,
      }) => {
        const apiKey = await getApiKey({
          fields: {
            'site-settings.contactEmail': {
              update: false,
            },
          },
        })
        const client = await mcp.connect(apiKey)
        const schemaResponse = await client.callTool({
          arguments: { slug: 'site-settings' },
          name: 'getGlobalSchema',
        })
        const schema = getToolDoc<JsonSchemaType>(schemaResponse)
        expect(schema.properties?.siteName).toBeDefined()
        expect(schema.properties?.contactEmail).toBeUndefined()
        vi.stubEnv('NODE_ENV', 'development')
        const overrideClient = await mcp.connect(apiKey, { overrideAccess: true })
        const overrideResponse = await overrideClient.callTool({
          arguments: { slug: 'site-settings' },
          name: 'getGlobalSchema',
        })
        const overrideSchema = getToolDoc<JsonSchemaType>(overrideResponse)
        expect(overrideSchema.properties?.contactEmail).toBeDefined()
      })
      it('getGlobalSchema describes per-locale row ids for localized arrays', async ({
        mcp,
        getApiKey,
      }) => {
        const apiKey = await getApiKey()
        const client = await mcp.connect(apiKey)
        const schemaResponse = await client.callTool({
          arguments: { slug: 'site-settings' },
          name: 'getGlobalSchema',
        })
        const schema = getToolDoc<Record<string, unknown>>(schemaResponse)
        const defs = (schema.$defs ?? {}) as Record<string, Record<string, unknown>>
        const props = schema.properties as Record<string, Record<string, unknown>>
        const rawId = (
          (props.navigation?.items as Record<string, unknown> | undefined)?.properties as
            | Record<string, unknown>
            | undefined
        )?.id as Record<string, unknown> | undefined
        const resolvedId =
          typeof rawId?.$ref === 'string' && rawId.$ref.startsWith('#/$defs/')
            ? defs[rawId.$ref.slice('#/$defs/'.length)]
            : rawId

        expect(resolvedId?.description).toContain('Row IDs belong to one locale.')
      })
      it('should find site-settings global with select', async ({ mcp, getApiKey, payload }) => {
        await payload.updateGlobal({
          slug: 'site-settings',
          data: {
            contactEmail: 'test@example.com',
            maintenanceMode: false,
            siteDescription: 'Should be excluded by select',
            siteName: 'MCP Site',
          },
          overrideAccess: true,
        })
        const apiKey = await getApiKey()
        const client = await mcp.connect(apiKey)
        const callResponse = await client.callTool({
          arguments: {
            slug: 'site-settings',
            select: { siteName: true },
          },
          name: 'findGlobal',
        })
        expect(callResponse).toBeDefined()
        expect(callResponse.content).toBeDefined()
        expect(callResponse.content[0].type).toBe('text')
        const responseText: string = callResponse.content[0].text
        expect(responseText).toContain('"siteName":"MCP Site"')
        expect(responseText).not.toContain('siteDescription')
        expect(responseText).not.toContain('contactEmail')
        expect(responseText).not.toContain('maintenanceMode')
      })
      it('should pass populate to findGlobal', async ({ mcp, getApiKey, payload }) => {
        const apiKey = await getApiKey()
        const client = await mcp.connect(apiKey)
        const findGlobalSpy = vi.spyOn(payload, 'findGlobal')
        try {
          const callResponse = await client.callTool({
            arguments: {
              slug: 'site-settings',
              populate: { users: { email: true } },
            },
            name: 'findGlobal',
          })
          expect(callResponse).toBeDefined()
          expect(findGlobalSpy).toHaveBeenCalledWith(
            expect.objectContaining({
              populate: { users: { email: true } },
              slug: 'site-settings',
            }),
          )
        } finally {
          findGlobalSpy.mockRestore()
        }
      })
      it('should update site-settings global', async ({ mcp, getApiKey }) => {
        const apiKey = await getApiKey()
        const client = await mcp.connect(apiKey)
        const callResponse = await client.callTool({
          arguments: {
            slug: 'site-settings',
            data: {
              maintenanceMode: false,
              siteDescription: 'A test site for MCP global operations',
              siteName: 'MCP payloadAPI probe',
            },
          },
          name: 'updateGlobal',
        })
        expect(callResponse).toBeDefined()
        expect(callResponse.content).toBeDefined()
        expect(callResponse.content[0].type).toBe('text')
        expect(callResponse.content[0].text).toContain(
          'Global "site-settings" updated successfully',
        )
      })
      it('should not update a global locked by another user unless overrideLock is true', async ({
        getApiKey,
        limitedUserId,
        mcp,
        payload,
      }) => {
        const { siteName } = await payload.findGlobal({
          slug: 'site-settings',
          overrideAccess: true,
        })
        onTestFinished(() =>
          payload.updateGlobal({ slug: 'site-settings', data: { siteName }, overrideAccess: true }),
        )
        // Another user has the global open in the Admin Panel
        const lock = await payload.create({
          collection: 'payload-locked-documents',
          data: {
            globalSlug: 'site-settings',
            user: { relationTo: 'users', value: limitedUserId },
          },
          overrideAccess: true,
        })
        onTestFinished(() =>
          payload.delete({
            collection: 'payload-locked-documents',
            overrideAccess: true,
            where: { id: { equals: lock.id } },
          }),
        )
        const apiKey = await getApiKey()
        const client = await mcp.connect(apiKey)

        const lockedResponse = await client.callTool({
          arguments: { slug: 'site-settings', data: { siteName: 'Updated through lock' } },
          name: 'updateGlobal',
        })
        expect(lockedResponse.isError).toBe(true)
        expect(getToolText(lockedResponse)).toContain('currently locked')

        const overrideResponse = await client.callTool({
          arguments: {
            slug: 'site-settings',
            data: { siteName: 'Updated through lock' },
            overrideLock: true,
          },
          name: 'updateGlobal',
        })
        expect(overrideResponse.isError).not.toBe(true)
        const settings = await payload.findGlobal({ slug: 'site-settings', overrideAccess: true })
        expect(settings.siteName).toBe('Updated through lock')
      })
      it('should update site-settings global with select', async ({ mcp, getApiKey }) => {
        const apiKey = await getApiKey()
        const client = await mcp.connect(apiKey)
        const callResponse = await client.callTool({
          arguments: {
            slug: 'site-settings',
            data: {
              maintenanceMode: false,
              siteDescription: 'Should not appear',
              siteName: 'MCP Test Site Select',
            },
            select: { siteName: true },
          },
          name: 'updateGlobal',
        })
        expect(callResponse).toBeDefined()
        expect(callResponse.content).toBeDefined()
        expect(callResponse.content[0].type).toBe('text')
        const responseText: string = callResponse.content[0].text
        expect(responseText).toContain('"siteName":"MCP Test Site Select"')
        expect(responseText).not.toContain('siteDescription')
        expect(responseText).not.toContain('maintenanceMode')
        expect(responseText).not.toContain('contactEmail')
      })
      it('should call global version tools', async ({ mcp, getApiKey, payload }) => {
        await payload.updateGlobal({
          slug: 'site-settings',
          data: {
            maintenanceMode: false,
            siteDescription: 'Initial global version',
            siteName: 'Versioned Global',
          },
          overrideAccess: true,
        })
        await payload.updateGlobal({
          slug: 'site-settings',
          data: {
            maintenanceMode: true,
            siteDescription: 'Updated global version',
            siteName: 'Versioned Global Updated',
          },
          overrideAccess: true,
        })
        const versions = await payload.findGlobalVersions({
          slug: 'site-settings',
          limit: 1,
          sort: '-updatedAt',
          overrideAccess: true,
        })
        const versionID = String(versions.docs[0]!.id)
        const apiKey = await getApiKey()
        const client = await mcp.connect(apiKey)
        const countResponse = await client.callTool({
          arguments: {
            slug: 'site-settings',
          },
          name: 'countGlobalVersions',
        })
        const countResult = getToolDoc<{
          totalDocs: number
        }>(countResponse)
        expect(countResult.totalDocs).toBeGreaterThanOrEqual(1)
        const findResponse = await client.callTool({
          arguments: {
            slug: 'site-settings',
            limit: 1,
          },
          name: 'findGlobalVersions',
        })
        const findResult = getToolDoc<{
          docs: Array<{
            id: number | string
          }>
        }>(findResponse)
        expect(findResult.docs).toHaveLength(1)
        const findByIDResponse = await client.callTool({
          arguments: {
            slug: 'site-settings',
            id: versionID,
          },
          name: 'findGlobalVersionByID',
        })
        const version = getToolDoc<{
          id: number | string
          version: {
            siteName: string
          }
        }>(findByIDResponse)
        expect(String(version.id)).toBe(versionID)
        expect(version.version.siteName).toContain('Versioned Global')
        const restoreResponse = await client.callTool({
          arguments: {
            slug: 'site-settings',
            id: versionID,
          },
          name: 'restoreGlobalVersion',
        })
        const restored = getToolDoc<{
          siteName: string
        }>(restoreResponse)
        expect(restored.siteName).toContain('Versioned Global')
      })
    })
    test.describe('Payload access control', () => {
      it('getConfigInfo: should omit entities when Payload access denies read', async ({
        mcp,
        getApiKey,
      }) => {
        const apiKey = await getApiKey({
          collections: {
            pages: {
              read: false,
            },
          },
          globals: {
            'site-settings': {
              read: false,
            },
          },
        })
        const client = await mcp.connect(apiKey)
        const response = await client.callTool({ arguments: {}, name: 'getConfigInfo' })
        const text = getToolText(response)
        expect(text).toContain('posts')
        expect(text).not.toContain('pages')
        expect(text).toContain('Globals: none')
        expect(text).not.toContain('site-settings')
      })
      it('getConfigInfo: should include entities when access is overridden', async ({
        mcp,
        getApiKey,
      }) => {
        const apiKey = await getApiKey({
          collections: {
            pages: {
              read: false,
            },
          },
          globals: {
            'site-settings': {
              read: false,
            },
          },
        })
        vi.stubEnv('NODE_ENV', 'development')
        const client = await mcp.connect(apiKey, { overrideAccess: true })
        const response = await client.callTool({ arguments: {}, name: 'getConfigInfo' })
        const text = getToolText(response)
        expect(text).toContain('pages')
        expect(text).toContain('Globals: site-settings')
      })
      it('getGlobalSchema: should not advertise global write tools when Payload access denies update', async ({
        mcp,
        getApiKey,
      }) => {
        const apiKey = await getApiKey({
          globals: {
            'site-settings': {
              update: false,
            },
          },
        })
        const client = await mcp.connect(apiKey)
        const toolsResponse = await client.listTools()
        const toolNames = toolsResponse.tools.map((tool: { name: string }) => tool.name)
        expect(toolNames).toContain('findGlobal')
        expect(toolNames).not.toContain('updateGlobal')
        // site-settings is the only global => not having access should hide the entire getGlobalSchema tool
        expect(toolNames).not.toContain('getGlobalSchema')
      })
      it('getCollectionSchema: should hide inaccessible fields inside nested field layouts', async ({
        mcp,
        getApiKey,
      }) => {
        const apiKey = await getApiKey({
          fields: {
            'field-types._index-15.rowText': {
              create: false,
              update: false,
            },
            'field-types._index-16-1.unnamedTabText': {
              create: false,
              update: false,
            },
            'field-types._index-16.namedTab.namedTabText': {
              create: false,
              update: false,
            },
            'field-types.arrayField.item': {
              create: false,
              update: false,
            },
            'field-types.groupField.groupText': {
              create: false,
              update: false,
            },
          },
        })
        const client = await mcp.connect(apiKey)
        const response = await client.callTool({
          arguments: {
            slug: 'field-types',
          },
          name: 'getCollectionSchema',
        })
        const schema = getToolDoc<JsonSchemaType>(response)
        expect(schema).not.toHaveProperty('properties.groupField.properties.groupText')
        expect(schema).toHaveProperty('properties.groupField.properties.groupNumber')
        expect(schema).not.toHaveProperty('properties.arrayField.items.properties.item')
        expect(schema).toHaveProperty('properties.arrayField.items.properties.itemNumber')
        expect(schema).not.toHaveProperty('properties.rowText')
        expect(schema).not.toHaveProperty('properties.namedTab.properties.namedTabText')
        expect(schema).not.toHaveProperty('properties.unnamedTabText')
      })
      it('getCollectionSchema: should hide inaccessible fields inside blocks', async ({
        mcp,
        getApiKey,
      }) => {
        const apiKey = await getApiKey({
          fields: {
            'pages.layout.hero.heading': {
              create: false,
              update: false,
            },
          },
        })
        const client = await mcp.connect(apiKey)
        const response = await client.callTool({
          arguments: {
            slug: 'pages',
          },
          name: 'getCollectionSchema',
        })
        const schema = getToolDoc<JsonSchemaType>(response)
        expect(schema).not.toHaveProperty('properties.layout.items.oneOf.0.properties.heading')
        expect(schema).toHaveProperty('properties.layout.items.oneOf.0.properties.subheading')
        expect(schema).not.toHaveProperty(
          'properties.layout.items.oneOf.0.required',
          expect.arrayContaining(['heading']),
        )
      })
      it('getCollectionSchema: should intersect collection and field write access', async ({
        mcp,
        getApiKey,
      }) => {
        const deniedCreateApiKey = await getApiKey({
          collections: {
            pages: {
              update: false,
            },
          },
          fields: {
            'pages.title': {
              create: false,
            },
          },
        })
        const deniedCreateClient = await mcp.connect(deniedCreateApiKey)
        const deniedCreateResponse = await deniedCreateClient.callTool({
          arguments: {
            slug: 'pages',
          },
          name: 'getCollectionSchema',
        })
        const deniedCreateSchema = getToolDoc<JsonSchemaType>(deniedCreateResponse)
        expect(deniedCreateSchema.properties?.title).toBeUndefined()
        expect(deniedCreateSchema.required).not.toContain('title')
        const deniedUpdateApiKey = await getApiKey({
          collections: {
            pages: {
              update: false,
            },
          },
          fields: {
            'pages.title': {
              update: false,
            },
          },
        })
        const deniedUpdateClient = await mcp.connect(deniedUpdateApiKey)
        const deniedUpdateResponse = await deniedUpdateClient.callTool({
          arguments: {
            slug: 'pages',
          },
          name: 'getCollectionSchema',
        })
        const deniedUpdateSchema = getToolDoc<JsonSchemaType>(deniedUpdateResponse)
        expect(deniedUpdateSchema.properties?.title).toBeDefined()
        expect(deniedUpdateSchema.required).toContain('title')
      })
      it('getCollectionSchema: should list writable fields when update access returns a query', async ({
        getApiKey,
        mcp,
        payload,
      }) => {
        const pagesConfig = payload.collections.pages.config
        const originalUpdateAccess = pagesConfig.access.update
        // Row-level access, such as a multi-tenant rule: update is allowed on some documents only.
        pagesConfig.access.update = () => ({ title: { exists: true } })
        onTestFinished(() => {
          pagesConfig.access.update = originalUpdateAccess
        })
        const apiKey = await getApiKey({
          collections: {
            pages: {
              create: false,
            },
          },
        })
        const client = await mcp.connect(apiKey)
        const response = await client.callTool({
          arguments: {
            slug: 'pages',
          },
          name: 'getCollectionSchema',
        })
        expect(response.isError).not.toBe(true)
        const schema = getToolDoc<JsonSchemaType>(response)
        expect(schema.properties?.title).toBeDefined()
        expect(schema).toHaveProperty('properties.layout.items.oneOf.0.properties.heading')
      })
      it('getCollectionSchema: should reject when Payload access denies all write operations', async ({
        mcp,
        getApiKey,
      }) => {
        // Only deny getCollectionSchema call if ALL write operations are false
        const apiKey = await getApiKey({
          collections: {
            pages: {
              create: false,
              update: false,
            },
          },
        })
        const client = await mcp.connect(apiKey)
        const responseWriteFalse = await client.callTool({
          arguments: {
            slug: 'pages',
          },
          name: 'getCollectionSchema',
        })
        expect(responseWriteFalse.isError).toBe(true)
        expect(getToolText(responseWriteFalse)).toContain(
          'MCP access to "getCollectionSchema" is not enabled for collection "pages"',
        )
        vi.stubEnv('NODE_ENV', 'development')
        const overrideClient = await mcp.connect(apiKey, { overrideAccess: true })
        const overrideResponse = await overrideClient.callTool({
          arguments: {
            slug: 'pages',
          },
          name: 'getCollectionSchema',
        })
        expect(overrideResponse.isError).not.toBe(true)
        const overrideSchema = getToolDoc<JsonSchemaType>(overrideResponse)
        expect(overrideSchema.properties?.title).toBeDefined()
        vi.unstubAllEnvs()
        const responseUpdateFalse = await (
          await mcp.connect(
            await getApiKey({
              collections: {
                pages: {
                  update: false,
                },
              },
            }),
          )
        ).callTool({
          arguments: {
            slug: 'pages',
          },
          name: 'getCollectionSchema',
        })
        expect(responseUpdateFalse.isError).not.toBe(true)
        const responseCreateFalse = await (
          await mcp.connect(
            await getApiKey({
              collections: {
                pages: {
                  create: false,
                },
              },
            }),
          )
        ).callTool({
          arguments: {
            slug: 'pages',
          },
          name: 'getCollectionSchema',
        })
        expect(responseCreateFalse.isError).not.toBe(true)
      })
      it('updateDocument: should reject when Payload access denies that operation', async ({
        mcp,
        getApiKey,
      }) => {
        const apiKey = await getApiKey({
          collections: {
            pages: {
              update: false,
            },
          },
        })
        const client = await mcp.connect(apiKey)
        const toolsResponse = await client.listTools()
        const updateTool = toolsResponse.tools.find(
          (tool: { name: string }) => tool.name === 'updateDocument',
        )
        expect(updateTool).toBeDefined()
        expect(updateTool?.inputSchema).not.toHaveProperty('properties.slug.enum')

        const callResponse = await client.callTool({
          arguments: {
            slug: 'pages',
            data: {
              title: 'Page Updated Without Access',
            },
            id: 'page-without-update-access',
          },
          name: 'updateDocument',
        })
        expect(callResponse.isError).toBe(true)
        expect(getToolText(callResponse)).toContain(
          'MCP access to "updateDocument" is not enabled for collection "pages"',
        )
      })
    })
    test.describe('Minified JSON responses', () => {
      const createdIDs: string[] = []

      test.afterEach(async ({ payload }) => {
        for (const id of createdIDs) {
          await payload.delete({ collection: 'posts', id, overrideAccess: true })
        }
        createdIDs.length = 0
      })

      it('should return minified JSON without newlines or indentation in resource responses', async ({
        mcp,
        getApiKey,
        payload,
      }) => {
        const doc = await payload.create({
          collection: 'posts',
          data: {
            title: 'Minified JSON Test',
            content: 'Content for minified test.',
          },
          overrideAccess: true,
        })
        createdIDs.push(doc.id)

        const apiKey = await getApiKey()
        const client = await mcp.connect(apiKey)
        const callResponse = await client.callTool({
          arguments: {
            slug: 'posts',
            limit: 1,
            page: 1,
            where: { title: { equals: 'Minified JSON Test' } },
          },
          name: 'findDocuments',
        })
        const responseText: string = callResponse.content[0].text
        const jsonBlocks = responseText.match(/```json\n[\s\S]*?```/g)
        expect(jsonBlocks).toBeTruthy()
        for (const block of jsonBlocks!) {
          const jsonContent = block.replace(/```json\n/, '').replace(/\n```/, '')
          // Minified JSON should be a single line with no indentation
          expect(jsonContent).not.toMatch(/\n\s+/)
          // Should be valid JSON
          expect(() => JSON.parse(jsonContent)).not.toThrow()
        }
      })
      it('should return minified JSON in global responses', async ({ mcp, getApiKey }) => {
        const apiKey = await getApiKey()
        const client = await mcp.connect(apiKey)
        const callResponse = await client.callTool({
          arguments: { slug: 'site-settings' },
          name: 'findGlobal',
        })
        const responseText: string = callResponse.content[0].text
        const jsonBlocks = responseText.match(/```json\n[\s\S]*?```/g)
        expect(jsonBlocks).toBeTruthy()
        for (const block of jsonBlocks!) {
          const jsonContent = block.replace(/```json\n/, '').replace(/\n```/, '')
          expect(jsonContent).not.toMatch(/\n\s+/)
          expect(() => JSON.parse(jsonContent)).not.toThrow()
        }
      })
      it('should return minified JSON in findByID resource responses', async ({
        mcp,
        getApiKey,
        payload,
      }) => {
        const doc = await payload.create({
          collection: 'posts',
          data: {
            title: 'Minified JSON FindByID Test',
            content: 'Content for findByID minified test.',
          },
          overrideAccess: true,
        })
        createdIDs.push(doc.id)

        const apiKey = await getApiKey()
        const client = await mcp.connect(apiKey)
        const callResponse = await client.callTool({
          arguments: {
            slug: 'posts',
            id: doc.id,
          },
          name: 'findDocuments',
        })
        const responseText: string = callResponse.content[0].text
        // findByID response format: `Resource from collection "posts":\n${JSON.stringify(doc)}`
        // (no fenced code block — extract the JSON from the second line)
        const jsonPart = responseText.split('\n').slice(1).join('\n')
        expect(jsonPart).toBeTruthy()
        expect(() => JSON.parse(jsonPart)).not.toThrow()
        // Minified JSON should be a single line with no newlines
        expect(jsonPart).not.toContain('\n')
      })
    })
    test.describe('Localization', () => {
      it('should include locale parameters in tool schemas', async ({ mcp, getApiKey }) => {
        const apiKey = await getApiKey()
        const client = await mcp.connect(apiKey)
        const toolsResponse = await client.listTools()
        expect(toolsResponse.tools).toBeDefined()
        // Check createDocuments has locale parameters
        const createTool = toolsResponse.tools.find((t: any) => t.name === 'createDocuments')
        expect(createTool).toBeDefined()
        expect(createTool.inputSchema.properties.locale).toBeDefined()
        expect(createTool.inputSchema.properties.locale.type).toBe('string')
        expect(createTool.inputSchema.properties.locale.description).toContain('locale code')
        expect(createTool.inputSchema.properties.fallbackLocale).toBeDefined()
        // Check updateDocument has locale parameters
        const updateTool = toolsResponse.tools.find((t: any) => t.name === 'updateDocument')
        expect(updateTool).toBeDefined()
        expect(updateTool.inputSchema.properties.locale).toBeDefined()
        expect(updateTool.inputSchema.properties.fallbackLocale).toBeDefined()
        // Check findDocuments has locale parameters
        const findTool = toolsResponse.tools.find((t: any) => t.name === 'findDocuments')
        expect(findTool).toBeDefined()
        expect(findTool.inputSchema.properties.locale).toBeDefined()
        expect(findTool.inputSchema.properties.fallbackLocale).toBeDefined()
        // Check deleteDocuments has locale parameters
        const deleteTool = toolsResponse.tools.find((t: any) => t.name === 'deleteDocuments')
        expect(deleteTool).toBeDefined()
        expect(deleteTool.inputSchema.properties.locale).toBeDefined()
        expect(deleteTool.inputSchema.properties.fallbackLocale).toBeDefined()
      })
      it('should create post with specific locale', async ({ mcp, getApiKey }) => {
        const apiKey = await getApiKey()
        const client = await mcp.connect(apiKey)
        const callResponse = await callCreateDocumentsWithOne(client, {
          arguments: {
            slug: 'posts',
            data: {
              content: 'This is my first post in English',
              title: 'Hello World',
            },
            locale: 'en',
          },
        })
        expect(callResponse).toBeDefined()
        expect(callResponse.content[0].text).toContain('Created 1 of 1 documents')
        expect(callResponse.content[0].text).toContain('"title":"Hello World"')
        expect(callResponse.content[0].text).toContain(
          '"content":"This is my first post in English"',
        )
      })
      it('should update post to add translation', async ({ mcp, getApiKey, payload }) => {
        // First create a post in English
        const englishPost = await payload.create({
          collection: 'posts',
          data: {
            content: 'English Content',
            title: 'English Title',
          },
          overrideAccess: true,
        })
        // Update with Spanish translation via MCP
        const apiKey = await getApiKey()
        const client = await mcp.connect(apiKey)
        const callResponse = await client.callTool({
          arguments: {
            slug: 'posts',
            id: englishPost.id,
            data: {
              content: 'Contenido Español',
              title: 'Título Español',
            },
            locale: 'es',
            returning: true,
          },
          name: 'updateDocument',
        })
        expect(callResponse).toBeDefined()
        expect(callResponse.content[0].text).toContain('Document updated successfully')
        expect(callResponse.content[0].text).toContain('"title":"Título Español"')
        expect(callResponse.content[0].text).toContain('"content":"Contenido Español"')
      })
      it('should find post in specific locale', async ({ mcp, getApiKey, payload }) => {
        // Create a post with English and Spanish translations
        const post = await payload.create({
          collection: 'posts',
          data: {
            content: 'English Content',
            title: 'English Post',
          },
          overrideAccess: true,
        })
        await payload.update({
          id: post.id,
          collection: 'posts',
          data: {
            content: 'Contenido Español',
            title: 'Publicación Española',
          },
          locale: 'es',
          overrideAccess: true,
        })
        // Find in Spanish via MCP
        const apiKey = await getApiKey()
        const client = await mcp.connect(apiKey)
        const callResponse = await client.callTool({
          arguments: {
            slug: 'posts',
            id: post.id,
            locale: 'es',
          },
          name: 'findDocuments',
        })
        expect(callResponse).toBeDefined()
        expect(callResponse.content[0].text).toContain(
          '"title":"Publicación Española (MCP Hook Override)"',
        )
        expect(callResponse.content[0].text).toContain('"content":"Contenido Español"')
      })
      it('should find post with all locales', async ({ mcp, getApiKey, payload }) => {
        // Create a post with multiple translations
        const post = await payload.create({
          collection: 'posts',
          data: {
            content: 'English Content',
            title: 'English Title',
          },
          overrideAccess: true,
        })
        await payload.update({
          id: post.id,
          collection: 'posts',
          data: {
            content: 'Contenido Español',
            title: 'Título Español',
          },
          locale: 'es',
          overrideAccess: true,
        })
        await payload.update({
          id: post.id,
          collection: 'posts',
          data: {
            content: 'Contenu Français',
            title: 'Titre Français',
          },
          locale: 'fr',
          overrideAccess: true,
        })
        // Find with locale: all via MCP
        const apiKey = await getApiKey()
        const client = await mcp.connect(apiKey)
        const callResponse = await client.callTool({
          arguments: {
            slug: 'posts',
            id: post.id,
            locale: 'all',
          },
          name: 'findDocuments',
        })
        expect(callResponse).toBeDefined()
        const responseText = callResponse.content[0].text
        // Should contain locale objects with all translations
        expect(responseText).toContain('"en":')
        expect(responseText).toContain('"es":')
        expect(responseText).toContain('"fr":')
        expect(responseText).toContain('English Title (MCP Hook Override)')
        expect(responseText).toContain('Título Español (MCP Hook Override)')
        expect(responseText).toContain('Titre Français (MCP Hook Override)')
      })
      it('should use fallback locale when translation does not exist', async ({
        mcp,
        getApiKey,
        payload,
      }) => {
        // Create a post only in English with explicit content
        const post = await payload.create({
          collection: 'posts',
          data: {
            title: 'English Only Title',
          },
          locale: 'en',
          overrideAccess: true,
        })
        // Try to find in French (which doesn't exist)
        const apiKey = await getApiKey()
        const client = await mcp.connect(apiKey)
        const json = await client.callTool({
          arguments: {
            slug: 'posts',
            id: post.id,
            locale: 'fr',
          },
          name: 'findDocuments',
        })
        expect(json).toBeDefined()
        expect(json.content).toBeDefined()
        expect(json.content[0].type).toBe('text')
        // Should fallback to English (with default value for content)
        expect(json.content[0].text).toContain('"title":"English Only Title (MCP Hook Override)"')
        expect(json.content[0].text).toContain('"content":"Hello World."')
      })
    })
    test.describe('Field Types', () => {
      test.describe('Schema validation', () => {
        const getFieldTypeInputProps = async (mcp: any, apiKey: string) => {
          const client = await mcp.connect(apiKey)
          const schemaResponse = await client.callTool({
            arguments: { slug: 'field-types' },
            name: 'getCollectionSchema',
          })
          return getToolDoc<any>(schemaResponse).properties
        }
        it('should not include ui field in create tool schema', async ({ mcp, getApiKey }) => {
          const apiKey = await getApiKey()
          const inputProps = await getFieldTypeInputProps(mcp, apiKey)
          expect(inputProps).not.toHaveProperty('uiField')
        })
        it('should include group field as nested object in create tool schema', async ({
          mcp,
          getApiKey,
        }) => {
          const apiKey = await getApiKey()
          const inputProps = await getFieldTypeInputProps(mcp, apiKey)
          expect(inputProps.groupField).toBeDefined()
          expect(inputProps.groupField.type).toBe('object')
          expect(inputProps.groupField.properties).toBeDefined()
          expect(inputProps.groupField.properties.groupText).toBeDefined()
          expect(inputProps.groupField.properties.groupNumber).toBeDefined()
        })
        it('should include collapsible children as top-level fields in create tool schema', async ({
          mcp,
          getApiKey,
        }) => {
          const apiKey = await getApiKey()
          const inputProps = await getFieldTypeInputProps(mcp, apiKey)
          // Children of collapsible appear at the top level, not under a `collapsible` key
          expect(inputProps.collapsibleText).toBeDefined()
          // Nullable text fields render as a type array: ['string', 'null']
          expect(inputProps.collapsibleText.type).toContain('string')
          expect(inputProps.collapsibleText.type).toContain('null')
        })
        it('should include row children as top-level fields in create tool schema', async ({
          mcp,
          getApiKey,
        }) => {
          const apiKey = await getApiKey()
          const inputProps = await getFieldTypeInputProps(mcp, apiKey)
          // Children of row appear at the top level, not under a `row` key
          expect(inputProps.rowText).toBeDefined()
          expect(inputProps.rowText.type).toContain('string')
          expect(inputProps.rowText.type).toContain('null')
        })
        it('should include named tab as nested object and unnamed tab children at top level in create tool schema', async ({
          mcp,
          getApiKey,
        }) => {
          const apiKey = await getApiKey()
          const inputProps = await getFieldTypeInputProps(mcp, apiKey)
          // Named tab appears as a nested object
          expect(inputProps.namedTab).toBeDefined()
          expect(inputProps.namedTab.type).toBe('object')
          expect(inputProps.namedTab.properties).toBeDefined()
          expect(inputProps.namedTab.properties.namedTabText).toBeDefined()
          // Unnamed tab children appear at the top level
          expect(inputProps.unnamedTabText).toBeDefined()
          expect(inputProps.unnamedTabText.type).toContain('string')
          expect(inputProps.unnamedTabText.type).toContain('null')
        })
        it('should include select field with enum values in create tool schema', async ({
          mcp,
          getApiKey,
        }) => {
          const apiKey = await getApiKey()
          const inputProps = await getFieldTypeInputProps(mcp, apiKey)
          expect(inputProps.selectField).toBeDefined()
          expect(inputProps.selectField.enum).toBeDefined()
          expect(inputProps.selectField.enum).toContain('option1')
          expect(inputProps.selectField.enum).toContain('option2')
          expect(inputProps.selectField.enum).toContain('option3')
        })
        it('should include radio field with enum values in create tool schema', async ({
          mcp,
          getApiKey,
        }) => {
          const apiKey = await getApiKey()
          const inputProps = await getFieldTypeInputProps(mcp, apiKey)
          expect(inputProps.radioField).toBeDefined()
          expect(inputProps.radioField.enum).toBeDefined()
          expect(inputProps.radioField.enum).toContain('radio1')
          expect(inputProps.radioField.enum).toContain('radio2')
          expect(inputProps.radioField.enum).toContain('radio3')
        })
        it('should include array field with item schema in create tool schema', async ({
          mcp,
          getApiKey,
        }) => {
          const apiKey = await getApiKey()
          const inputProps = await getFieldTypeInputProps(mcp, apiKey)
          expect(inputProps.arrayField).toBeDefined()
          expect(inputProps.arrayField.type).toContain('array')
          expect(inputProps.arrayField.items).toBeDefined()
          expect(inputProps.arrayField.items.properties).toBeDefined()
          expect(inputProps.arrayField.items.properties.item).toBeDefined()
          expect(inputProps.arrayField.items.properties.itemNumber).toBeDefined()
        })
      })
      test.describe('Create + round-trip', () => {
        it('should create and find document with atomic data fields (text, textarea, number, email, checkbox)', async ({
          mcp,
          getApiKey,
        }) => {
          const apiKey = await getApiKey()
          const client = await mcp.connect(apiKey)
          const callResponse = await callCreateDocumentsWithOne(client, {
            arguments: {
              slug: 'field-types',
              data: {
                textField: 'Hello MCP',
                textareaField: 'Multi-line\ntext content',
                numberField: 42,
                emailField: 'test@example.com',
                checkboxField: true,
              },
            },
          })
          expect(callResponse).toBeDefined()
          expect(callResponse.isError).toBeFalsy()
          expect(callResponse.content[0].type).toBe('text')
          expect(callResponse.content[0].text).toContain(
            'Created 1 of 1 documents in collection "field-types".',
          )
          const doc = getCreatedDocument(callResponse)
          expect(doc.textField).toBe('Hello MCP')
          expect(doc.textareaField).toBe('Multi-line\ntext content')
          expect(doc.numberField).toBe(42)
          expect(doc.emailField).toBe('test@example.com')
          expect(doc.checkboxField).toBe(true)
        })
        it('should return the collection schema when createDocuments fails validation', async ({
          mcp,
          getApiKey,
        }) => {
          const apiKey = await getApiKey()
          const client = await mcp.connect(apiKey)
          const callResponse = await callCreateDocumentsWithOne(client, {
            arguments: {
              slug: 'field-types',
              data: {
                numberField: 'not a number',
              },
            },
          })
          expect(callResponse.isError).toBe(true)
          expect(callResponse.content[0].text).toContain('Use this schema for data')
          expect(callResponse.content[0].text).toContain('"numberField"')
          expect((callResponse as any).structuredContent).toMatchObject({
            errors: [
              {
                index: 0,
                message: expect.stringContaining(
                  'data.numberField: Invalid input: expected number, received string',
                ),
              },
            ],
            schema: {
              properties: {
                numberField: expect.any(Object),
              },
            },
          })
        })
        it('should create document with date, code, and json fields', async ({
          mcp,
          getApiKey,
        }) => {
          const apiKey = await getApiKey()
          const client = await mcp.connect(apiKey)
          const testDate = '2024-01-15T10:30:00.000Z'
          const callResponse = await callCreateDocumentsWithOne(client, {
            arguments: {
              slug: 'field-types',
              data: {
                textField: 'Date/Code/JSON test',
                dateField: testDate,
                codeField: 'const x = 42;',
                jsonField: { key: 'value', nested: { count: 1 } },
              },
            },
          })
          expect(callResponse).toBeDefined()
          expect(callResponse.isError).toBeFalsy()
          const doc = getCreatedDocument(callResponse)
          expect(doc.codeField).toBe('const x = 42;')
          expect(doc.jsonField).toMatchObject({ key: 'value', nested: { count: 1 } })
          expect(doc.dateField).toBeDefined()
        })
        it('should create document with select field', async ({ mcp, getApiKey }) => {
          const apiKey = await getApiKey()
          const client = await mcp.connect(apiKey)
          const callResponse = await callCreateDocumentsWithOne(client, {
            arguments: {
              slug: 'field-types',
              data: {
                textField: 'Select test',
                selectField: 'option2',
              },
            },
          })
          expect(callResponse).toBeDefined()
          expect(callResponse.isError).toBeFalsy()
          const doc = getCreatedDocument(callResponse)
          expect(doc.selectField).toBe('option2')
        })
        it('should create document with radio field', async ({ mcp, getApiKey }) => {
          const apiKey = await getApiKey()
          const client = await mcp.connect(apiKey)
          const callResponse = await callCreateDocumentsWithOne(client, {
            arguments: {
              slug: 'field-types',
              data: {
                textField: 'Radio test',
                radioField: 'radio3',
              },
            },
          })
          expect(callResponse).toBeDefined()
          expect(callResponse.isError).toBeFalsy()
          const doc = getCreatedDocument(callResponse)
          expect(doc.radioField).toBe('radio3')
        })
        it('should create document with group field (nested object)', async ({
          mcp,
          getApiKey,
        }) => {
          const apiKey = await getApiKey()
          const client = await mcp.connect(apiKey)
          const callResponse = await callCreateDocumentsWithOne(client, {
            arguments: {
              slug: 'field-types',
              data: {
                textField: 'Group test',
                groupField: {
                  groupText: 'Inside the group',
                  groupNumber: 99,
                },
              },
            },
          })
          expect(callResponse).toBeDefined()
          expect(callResponse.isError).toBeFalsy()
          const doc = getCreatedDocument(callResponse)
          expect(doc.groupField).toBeDefined()
          expect(doc.groupField.groupText).toBe('Inside the group')
          expect(doc.groupField.groupNumber).toBe(99)
        })
        it('should create document with collapsible children at top level', async ({
          mcp,
          getApiKey,
        }) => {
          const apiKey = await getApiKey()
          const client = await mcp.connect(apiKey)
          const callResponse = await callCreateDocumentsWithOne(client, {
            arguments: {
              slug: 'field-types',
              data: {
                textField: 'Collapsible test',
                collapsibleText: 'Text inside collapsible',
              },
            },
          })
          expect(callResponse).toBeDefined()
          expect(callResponse.isError).toBeFalsy()
          const doc = getCreatedDocument(callResponse)
          // collapsibleText is stored at the top level of the document
          expect(doc.collapsibleText).toBe('Text inside collapsible')
        })
        it('should create document with row children at top level', async ({ mcp, getApiKey }) => {
          const apiKey = await getApiKey()
          const client = await mcp.connect(apiKey)
          const callResponse = await callCreateDocumentsWithOne(client, {
            arguments: {
              slug: 'field-types',
              data: {
                textField: 'Row test',
                rowText: 'Text inside row',
              },
            },
          })
          expect(callResponse).toBeDefined()
          expect(callResponse.isError).toBeFalsy()
          const doc = getCreatedDocument(callResponse)
          // rowText is stored at the top level of the document
          expect(doc.rowText).toBe('Text inside row')
        })
        it('should create document with tabs fields (named tab as object, unnamed tab children at top level)', async ({
          mcp,
          getApiKey,
        }) => {
          const apiKey = await getApiKey()
          const client = await mcp.connect(apiKey)
          const callResponse = await callCreateDocumentsWithOne(client, {
            arguments: {
              slug: 'field-types',
              data: {
                textField: 'Tabs test',
                namedTab: {
                  namedTabText: 'Inside named tab',
                },
                unnamedTabText: 'Inside unnamed tab',
              },
            },
          })
          expect(callResponse).toBeDefined()
          expect(callResponse.isError).toBeFalsy()
          const doc = getCreatedDocument(callResponse)
          // Named tab stored as nested object
          expect(doc.namedTab).toBeDefined()
          expect(doc.namedTab.namedTabText).toBe('Inside named tab')
          // Unnamed tab child stored at document top level
          expect(doc.unnamedTabText).toBe('Inside unnamed tab')
        })
        it('should create document with array field', async ({ mcp, getApiKey }) => {
          const apiKey = await getApiKey()
          const client = await mcp.connect(apiKey)
          const callResponse = await callCreateDocumentsWithOne(client, {
            arguments: {
              slug: 'field-types',
              data: {
                textField: 'Array test',
                arrayField: [
                  { item: 'First item', itemNumber: 1 },
                  { item: 'Second item', itemNumber: 2 },
                ],
              },
            },
          })
          expect(callResponse).toBeDefined()
          expect(callResponse.isError).toBeFalsy()
          const doc = getCreatedDocument(callResponse)
          expect(doc.arrayField).toHaveLength(2)
          expect(doc.arrayField[0].item).toBe('First item')
          expect(doc.arrayField[0].itemNumber).toBe(1)
          expect(doc.arrayField[1].item).toBe('Second item')
          expect(doc.arrayField[1].itemNumber).toBe(2)
        })
        it('should find documents in field-types collection', async ({
          mcp,
          getApiKey,
          payload,
        }) => {
          const created = await (payload as any).create({
            collection: 'field-types',
            data: { textField: 'Findable doc', numberField: 7 },
            overrideAccess: true,
          })
          const apiKey = await getApiKey()
          const client = await mcp.connect(apiKey)
          const callResponse = await client.callTool({
            arguments: {
              slug: 'field-types',
              where: { textField: { equals: 'Findable doc' } },
            },
            name: 'findDocuments',
          })
          expect(callResponse).toBeDefined()
          expect(callResponse.isError).toBeFalsy()
          expect(callResponse.content[0].text).toContain('Collection: "field-types"')
          expect(callResponse.content[0].text).toContain('"textField":"Findable doc"')
          expect(callResponse.content[0].text).toContain('"numberField":7')
        })
      })
      test.describe('Update', () => {
        it('should update document with group field', async ({ mcp, getApiKey, payload }) => {
          const created = await (payload as any).create({
            collection: 'field-types',
            data: {
              textField: 'Group update test',
              groupField: { groupText: 'Original', groupNumber: 1 },
            },
            overrideAccess: true,
          })
          const apiKey = await getApiKey()
          const client = await mcp.connect(apiKey)
          const callResponse = await client.callTool({
            arguments: {
              slug: 'field-types',
              id: created.id,
              data: {
                groupField: {
                  groupText: 'Updated group text',
                  groupNumber: 100,
                },
              },
              returning: true,
            },
            name: 'updateDocument',
          })
          expect(callResponse).toBeDefined()
          expect(callResponse.isError).toBeFalsy()
          expect(callResponse.content[0].text).toContain(
            'Document updated successfully in collection "field-types"!',
          )
          const doc = getToolDoc(callResponse)
          expect(doc.groupField.groupText).toBe('Updated group text')
          expect(doc.groupField.groupNumber).toBe(100)
        })
        it('should update one required field in a group without requiring its siblings', async ({
          getApiKey,
          mcp,
          payload,
        }) => {
          const created = await (payload as any).create({
            collection: 'field-types',
            data: {
              groupField: { groupText: 'Original', groupNumber: 1 },
              requireGroupField: true,
              textField: 'Partial group update test',
            },
            overrideAccess: true,
          })
          const apiKey = await getApiKey()
          const client = await mcp.connect(apiKey)
          const callResponse = await client.callTool({
            arguments: {
              slug: 'field-types',
              id: created.id,
              data: {
                groupField: {
                  groupText: 'Updated group text',
                },
              },
              returning: true,
            },
            name: 'updateDocument',
          })

          expect(callResponse.isError).toBeFalsy()

          const doc = getToolDoc(callResponse)

          expect(doc.groupField).toEqual({
            groupText: 'Updated group text',
            groupNumber: 1,
          })
        })

        it('should return the collection schema when updateDocument fails validation', async ({
          mcp,
          getApiKey,
          payload,
        }) => {
          const created = await (payload as any).create({
            collection: 'field-types',
            data: {
              numberField: 1,
              textField: 'Validation update test',
            },
            overrideAccess: true,
          })
          const apiKey = await getApiKey()
          const client = await mcp.connect(apiKey)
          const callResponse = await client.callTool({
            arguments: {
              slug: 'field-types',
              id: created.id,
              data: {
                numberField: 'not a number',
              },
            },
            name: 'updateDocument',
          })
          expect(callResponse.isError).toBe(true)
          expect(callResponse.content[0].text).toContain('Use this schema for data')
          expect(callResponse.content[0].text).toContain('"numberField"')
          expect((callResponse as any).structuredContent).toMatchObject({
            errors: [
              {
                message: 'Invalid input: expected number, received string',
                path: 'data.numberField',
              },
            ],
            schema: {
              properties: {
                numberField: expect.any(Object),
              },
            },
          })
        })
        it('should update document with collapsible field (children at top level)', async ({
          mcp,
          getApiKey,
          payload,
        }) => {
          const created = await (payload as any).create({
            collection: 'field-types',
            data: {
              textField: 'Collapsible update test',
              collapsibleText: 'Original collapsible text',
            },
            overrideAccess: true,
          })
          const apiKey = await getApiKey()
          const client = await mcp.connect(apiKey)
          const callResponse = await client.callTool({
            arguments: {
              slug: 'field-types',
              id: created.id,
              data: {
                collapsibleText: 'Updated collapsible text',
              },
              returning: true,
            },
            name: 'updateDocument',
          })
          expect(callResponse).toBeDefined()
          expect(callResponse.isError).toBeFalsy()
          const doc = getToolDoc(callResponse)
          expect(doc.collapsibleText).toBe('Updated collapsible text')
        })
        it('should update document with array field', async ({ mcp, getApiKey, payload }) => {
          const created = await (payload as any).create({
            collection: 'field-types',
            data: {
              textField: 'Array update test',
              arrayField: [{ item: 'Original item', itemNumber: 0 }],
            },
            overrideAccess: true,
          })
          const apiKey = await getApiKey()
          const client = await mcp.connect(apiKey)
          const callResponse = await client.callTool({
            arguments: {
              slug: 'field-types',
              id: created.id,
              data: {
                arrayField: [
                  { item: 'Updated item A', itemNumber: 10 },
                  { item: 'Updated item B', itemNumber: 20 },
                  { item: 'Updated item C', itemNumber: 30 },
                ],
              },
              returning: true,
            },
            name: 'updateDocument',
          })
          expect(callResponse).toBeDefined()
          expect(callResponse.isError).toBeFalsy()
          const doc = getToolDoc(callResponse)
          expect(doc.arrayField).toHaveLength(3)
          expect(doc.arrayField[0].item).toBe('Updated item A')
          expect(doc.arrayField[2].itemNumber).toBe(30)
        })
        it('should keep table rows as arrays when an agent adds a row to a json field', async ({
          getApiKey,
          mcp,
          payload,
        }) => {
          const created = await payload.create({
            collection: 'field-types',
            data: {
              jsonField: {
                columns: ['Plan', 'Monthly price'],
                rows: [
                  ['Starter', 9],
                  ['Pro', 29],
                ],
              },
              textField: 'Pricing table',
            },
            overrideAccess: true,
          })

          onTestFinished(async () => {
            await payload.delete({
              id: created.id,
              collection: 'field-types',
              overrideAccess: true,
            })
          })

          const pricingTable = {
            columns: ['Plan', 'Monthly price'],
            rows: [
              ['Starter', 9],
              ['Pro', 29],
              ['Team', 79],
            ],
          }
          const apiKey = await getApiKey()
          const client = await mcp.connect(apiKey)
          const callResponse = await client.callTool({
            arguments: {
              slug: 'field-types',
              id: created.id,
              data: { jsonField: pricingTable },
            },
            name: 'updateDocument',
          })

          expect(callResponse.isError).toBeFalsy()

          const stored = await payload.findByID({
            id: created.id,
            collection: 'field-types',
            overrideAccess: true,
          })

          expect(stored.jsonField).toEqual(pricingTable)
        })
      })
      test.describe('Display field safety', () => {
        it('should create document with ui field present without errors and ui field absent from response', async ({
          mcp,
          getApiKey,
        }) => {
          const apiKey = await getApiKey()
          const client = await mcp.connect(apiKey)
          // Create a doc without passing any `uiField` value (it has no stored data)
          const callResponse = await callCreateDocumentsWithOne(client, {
            arguments: {
              slug: 'field-types',
              data: {
                textField: 'UI field safety test',
              },
            },
          })
          expect(callResponse).toBeDefined()
          expect(callResponse.isError).toBeFalsy()
          expect(callResponse.content[0].text).toContain('Created 1 of 1 documents')
          const doc = getCreatedDocument(callResponse)
          // uiField has no stored data and should not appear in the document
          expect(doc).not.toHaveProperty('uiField')
        })
        it('should create and find document with all structural layout fields populated', async ({
          mcp,
          getApiKey,
        }) => {
          const apiKey = await getApiKey()
          const client = await mcp.connect(apiKey)
          const callResponse = await callCreateDocumentsWithOne(client, {
            arguments: {
              slug: 'field-types',
              data: {
                textField: 'All layout fields test',
                groupField: { groupText: 'Group value', groupNumber: 5 },
                collapsibleText: 'Collapsible value',
                rowText: 'Row value',
                namedTab: { namedTabText: 'Named tab value' },
                unnamedTabText: 'Unnamed tab value',
              },
            },
          })
          expect(callResponse).toBeDefined()
          expect(callResponse.isError).toBeFalsy()
          const doc = getCreatedDocument(callResponse)
          // All data fields are stored correctly regardless of their container type
          expect(doc.groupField.groupText).toBe('Group value')
          expect(doc.groupField.groupNumber).toBe(5)
          expect(doc.collapsibleText).toBe('Collapsible value')
          expect(doc.rowText).toBe('Row value')
          expect(doc.namedTab.namedTabText).toBe('Named tab value')
          expect(doc.unnamedTabText).toBe('Unnamed tab value')
          // UI field is never present in stored documents
          expect(doc).not.toHaveProperty('uiField')
        })
      })
    })
  })
  test.describe('OAuth authorization server', () => {
    const redirectURI = 'http://localhost:33418/callback'

    const getUser = ({
      accessToken,
      restClient,
    }: {
      accessToken: string
      restClient: RESTClient
    }) =>
      restClient
        .GET('/users/me', { auth: false, headers: { Authorization: `JWT ${accessToken}` } })
        .then((res) => res.json())
        .then(({ user }) => user)

    // The browser of a logged-in user sends its login cookie
    const getBrowserHeaders = async (restClient: RESTClient) => ({
      Cookie: `payload-token=${await getLoginToken(restClient)}`,
      'Sec-Fetch-Site': 'same-origin',
    })

    const getConsent = ({
      headers,
      query,
      restClient,
    }: {
      headers: HeadersInit
      query: string
      restClient: RESTClient
    }) =>
      // The authorize endpoint sends the browser to the Allow page with the consent to show
      restClient
        .GET(`/mcp/oauth/authorize${query}`, { auth: false, headers })
        .then((res) =>
          new URL(res.headers.get('Location')!, restClient.serverURL).searchParams.get('consent')!,
        )

    const allow = ({
      consent,
      headers,
      restClient,
    }: {
      consent: string
      headers: Record<string, string>
      restClient: RESTClient
    }) =>
      restClient.POST('/mcp/oauth/authorize', {
        auth: false,
        body: new URLSearchParams({ consent, decision: 'allow' }).toString(),
        headers: { ...headers, 'Content-Type': 'application/x-www-form-urlencoded' },
      })

    // What the user's browser does: open the sign-in link while logged in, then click Allow
    const approve = async ({ query, restClient }: { query: string; restClient: RESTClient }) => {
      const headers = await getBrowserHeaders(restClient)
      const consent = await getConsent({ headers, query, restClient })
      const response = await allow({ consent, headers, restClient })

      // What the client receives at its redirect address
      return new URL(response.headers.get('Location')!).searchParams
    }

    const register = (restClient: RESTClient) =>
      restClient
        .POST('/mcp/oauth/register', {
          body: JSON.stringify({ client_name: 'Test client', redirect_uris: [redirectURI] }),
        })
        .then((res) => res.json())

    // What an MCP client does to sign in, up to receiving the authorization code
    const startSignIn = async (restClient: RESTClient) => {
      const { client_id } = await register(restClient)
      const codeVerifier = `${randomUUID()}${randomUUID()}`
      const callback = await approve({
        query: `?${new URLSearchParams({
          client_id,
          code_challenge: createHash('sha256').update(codeVerifier).digest('base64url'),
          code_challenge_method: 'S256',
          redirect_uri: redirectURI,
          response_type: 'code',
        })}`,
        restClient,
      })
      const code = callback.get('code')!

      return { client_id, code, codeVerifier }
    }

    const requestToken = ({
      params,
      restClient,
    }: {
      params: Record<string, string>
      restClient: RESTClient
    }) =>
      restClient.POST('/mcp/oauth/token', {
        body: new URLSearchParams(params).toString(),
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      })

    const signIn = async (restClient: RESTClient) => {
      const { client_id, code, codeVerifier } = await startSignIn(restClient)
      const tokens = await requestToken({
        params: {
          client_id,
          code,
          code_verifier: codeVerifier,
          grant_type: 'authorization_code',
          redirect_uri: redirectURI,
        },
        restClient,
      }).then((res) => res.json())

      return { client_id, tokens }
    }

    test('should sign MCP clients in through the admin login', async ({ payload, restClient }) => {
      enableOAuth(payload, { type: 'builtin' })
      let authorizationURL: undefined | URL
      let clientInformation: Awaited<ReturnType<OAuthClientProvider['clientInformation']>>
      let codeVerifier = ''
      let tokens: Awaited<ReturnType<OAuthClientProvider['tokens']>>
      const authProvider: OAuthClientProvider = {
        clientInformation: () => clientInformation,
        clientMetadata: { client_name: 'Test client', redirect_uris: [redirectURI] },
        codeVerifier: () => codeVerifier,
        redirectToAuthorization: (url) => {
          authorizationURL = url
        },
        redirectUrl: redirectURI,
        saveClientInformation: (information) => {
          clientInformation = information
        },
        saveCodeVerifier: (verifier) => {
          codeVerifier = verifier
        },
        saveTokens: (newTokens) => {
          tokens = newTokens
        },
        tokens: () => tokens,
      }
      // The client's own HTTP calls. Only /api is served in-process, so anything else is a 404.
      const fetch = async (url: string | URL, init?: RequestInit) => {
        const { pathname, search } = new URL(url)

        if (!pathname.startsWith('/api/')) {
          return new Response(null, { status: 404 })
        }

        const apiPath = `${pathname.slice('/api'.length)}${search}` as `/${string}`
        return init?.method === 'POST'
          ? restClient.POST(apiPath, { ...init, auth: false })
          : restClient.GET(apiPath, { ...init, auth: false })
      }
      const mcpURL = new URL(`${restClient.serverURL}/api/mcp`)

      const signInTransport = new StreamableHTTPClientTransport(mcpURL, { authProvider, fetch })

      await expect(
        new Client({ name: 'oauth-test', version: '1.0.0' }).connect(signInTransport),
      ).rejects.toThrow('Unauthorized')
      await signInTransport.finishAuth(
        await approve({ query: authorizationURL!.search, restClient }),
      )

      const client = new Client({ name: 'oauth-test', version: '1.0.0' })
      await client.connect(new StreamableHTTPClientTransport(mcpURL, { authProvider, fetch }))
      onTestFinished(() => client.close())

      const { tools } = await client.listTools()
      expect(tools.some((tool) => tool.name === 'findDocuments')).toBe(true)

      const {
        docs: [user],
      } = await payload.find({
        collection: 'users',
        overrideAccess: true,
        where: { email: { equals: devUser.email } },
      })
      expect(user?.sessions).toContainEqual(
        expect.objectContaining({
          type: 'mcp',
          metadata: { redirectHost: 'localhost:33418' },
          label: 'Test client',
        }),
      )
    })

    test('should only issue tokens to the client that started the sign-in', async ({
      payload,
      restClient,
    }) => {
      enableOAuth(payload, { type: 'builtin' })
      const { client_id, code, codeVerifier } = await startSignIn(restClient)
      const redeem = (verifier: string) =>
        requestToken({
          params: {
            client_id,
            code,
            code_verifier: verifier,
            grant_type: 'authorization_code',
            redirect_uri: redirectURI,
          },
          restClient,
        })

      expect((await redeem('wrong-verifier')).status).toBe(400)
      expect((await redeem(codeVerifier)).status).toBe(200)
    })

    test('should give clients new tokens for their refresh token', async ({
      payload,
      restClient,
    }) => {
      enableOAuth(payload, { type: 'builtin' })
      const { client_id, tokens } = await signIn(restClient)
      const refresh = (clientID: string) =>
        requestToken({
          params: {
            client_id: clientID,
            grant_type: 'refresh_token',
            refresh_token: tokens.refresh_token,
          },
          restClient,
        })

      // Only the client the refresh token was issued to can use it
      expect((await refresh('another-client')).status).toBe(400)

      const refreshed = await refresh(client_id).then((res) => res.json())

      expect(refreshed.refresh_token).not.toBe(tokens.refresh_token)
      expect(
        (await postInitialize({ authorization: `Bearer ${refreshed.access_token}`, restClient }))
          .status,
      ).toBe(200)
    })

    test('should sign clients out when a used refresh token comes back later', async ({
      payload,
      restClient,
    }) => {
      enableOAuth(payload, { type: 'builtin' })
      const { client_id, tokens } = await signIn(restClient)
      const refresh = (refreshToken: string) =>
        requestToken({
          params: { client_id, grant_type: 'refresh_token', refresh_token: refreshToken },
          restClient,
        })

      vi.useFakeTimers({ now: Date.now() + 3 * 60 * 60 * 1000, toFake: ['Date'] })
      onTestFinished(() => vi.useRealTimers())

      const refreshed = await refresh(tokens.refresh_token).then((res) => res.json())

      // Right after a refresh, the client may be refreshing twice at once
      expect((await refresh(tokens.refresh_token)).status).toBe(200)

      vi.useFakeTimers({ now: Date.now() + 60 * 1000, toFake: ['Date'] })

      expect((await refresh(tokens.refresh_token)).status).toBe(400)
      expect((await refresh(refreshed.refresh_token)).status).toBe(400)
      expect(
        (await postInitialize({ authorization: `Bearer ${refreshed.access_token}`, restClient }))
          .status,
      ).toBe(401)
    })

    test('should only accept access tokens for MCP', async ({ payload, restClient }) => {
      enableOAuth(payload, { type: 'builtin' })
      const { tokens } = await signIn(restClient)

      expect(
        (await postInitialize({ authorization: `Bearer ${tokens.access_token}`, restClient }))
          .status,
      ).toBe(200)
      expect(await getUser({ accessToken: tokens.access_token, restClient })).toBeNull()
    })

    test('should trade tokens from another service for MCP tokens', async ({
      payload,
      restClient,
    }) => {
      // This app's tokens, which it gives for a token another service issued for the user
      const tokens = { accessToken: 'exchanged-access-token', refreshToken: 'exchanged-refresh' }
      const exchangeToken = vi.fn(({ subjectToken }: { subjectToken: string }) =>
        subjectToken === 'token-from-another-service' ? tokens : null,
      )
      enableOAuth(payload, {
        type: 'builtin',
        authenticate: async ({ req, token }) => {
          const {
            docs: [user],
          } = await req.payload.find({
            collection: 'users',
            overrideAccess: true,
            where: { email: { equals: devUser.email } },
          })

          return token === tokens.accessToken && user ? { ...user, collection: 'users' } : null
        },
        exchangeToken,
        issueToken: () => tokens,
        refreshToken: ({ refreshToken }) => (refreshToken === tokens.refreshToken ? tokens : null),
      })
      const discovery = await restClient
        .GET('/mcp/oauth/.well-known/openid-configuration', { auth: false })
        .then((res) => res.json())
      expect(discovery.grant_types_supported).toContain(
        'urn:ietf:params:oauth:grant-type:token-exchange',
      )

      const { client_id } = await register(restClient)
      const exchange = (subjectToken: string, params?: Record<string, string>) =>
        requestToken({
          params: {
            client_id,
            grant_type: 'urn:ietf:params:oauth:grant-type:token-exchange',
            subject_token: subjectToken,
            subject_token_type: 'urn:ietf:params:oauth:token-type:access_token',
            ...params,
          },
          restClient,
        })

      const refused = await exchange('unknown-token')
      expect(refused.status).toBe(400)
      expect(await refused.json()).toEqual({ error: 'invalid_request' })

      // Nothing validates actor tokens, so delegation is refused even for an accepted subject token
      const delegated = await exchange('token-from-another-service', {
        actor_token: 'invalid',
        actor_token_type: 'urn:ietf:params:oauth:token-type:access_token',
      })
      expect(delegated.status).toBe(400)
      expect(await delegated.json()).toEqual({ error: 'invalid_request' })

      // The tokens only work for this MCP endpoint
      const elsewhere = await exchange('token-from-another-service', {
        resource: 'https://other.example.com/api/mcp',
      })
      expect(elsewhere.status).toBe(400)
      expect(await elsewhere.json()).toEqual({ error: 'invalid_target' })
      const otherAudience = await exchange('token-from-another-service', {
        audience: 'other-service',
        resource: `${restClient.serverURL}/api/mcp`,
      })
      expect(otherAudience.status).toBe(400)
      expect(await otherAudience.json()).toEqual({ error: 'invalid_target' })

      // Only access tokens are issued
      const idToken = await exchange('token-from-another-service', {
        requested_token_type: 'urn:ietf:params:oauth:token-type:id_token',
      })
      expect(idToken.status).toBe(400)
      expect(await idToken.json()).toEqual({ error: 'invalid_request' })

      // The tokens have no scopes, so the response couldn't report the ones it grants
      const scoped = await exchange('token-from-another-service', { scope: 'read' })
      expect(scoped.status).toBe(400)
      expect(await scoped.json()).toEqual({ error: 'invalid_scope' })

      const exchanged = await exchange('token-from-another-service', {
        requested_token_type: 'urn:ietf:params:oauth:token-type:access_token',
        resource: `${restClient.serverURL}/api/mcp`,
      }).then((res) => res.json())

      expect(exchangeToken).toHaveBeenLastCalledWith(
        expect.objectContaining({
          client: { name: 'Test client' },
          subjectTokenType: 'urn:ietf:params:oauth:token-type:access_token',
        }),
      )
      expect(
        (await postInitialize({ authorization: `Bearer ${exchanged.access_token}`, restClient }))
          .status,
      ).toBe(200)

      // Its refresh token works like one from an Allow click
      const refreshed = await requestToken({
        params: { client_id, grant_type: 'refresh_token', refresh_token: exchanged.refresh_token },
        restClient,
      })
      expect(refreshed.status).toBe(200)
    })

    test('should only offer token exchange when exchangeToken is set', async ({
      payload,
      restClient,
    }) => {
      enableOAuth(payload, { type: 'builtin' })
      const { client_id } = await register(restClient)
      const discovery = await restClient
        .GET('/mcp/oauth/.well-known/openid-configuration', { auth: false })
        .then((res) => res.json())

      expect(discovery.grant_types_supported).toEqual(['authorization_code', 'refresh_token'])

      const response = await requestToken({
        params: {
          client_id,
          grant_type: 'urn:ietf:params:oauth:grant-type:token-exchange',
          subject_token: 'token-from-another-service',
          subject_token_type: 'urn:ietf:params:oauth:token-type:access_token',
        },
        restClient,
      })

      expect(response.status).toBe(400)
      expect(await response.json()).toEqual({ error: 'unsupported_grant_type' })
    })

    test("should only let the browser's login allow MCP clients", async ({
      payload,
      restClient,
    }) => {
      enableOAuth(payload, { type: 'builtin' })
      const { tokens } = await signIn(restClient)
      const { client_id } = await register(restClient)
      const query = `?${new URLSearchParams({
        client_id,
        code_challenge: 'challenge',
        code_challenge_method: 'S256',
        redirect_uri: redirectURI,
        response_type: 'code',
      })}`
      const consent = await getConsent({
        headers: await getBrowserHeaders(restClient),
        query,
        restClient,
      })

      // An MCP client's own access token, in the header or as the login cookie
      for (const headers of [
        { Authorization: `Bearer ${tokens.access_token}` },
        { Cookie: `payload-token=${tokens.access_token}`, 'Sec-Fetch-Site': 'same-origin' },
      ]) {
        const signInPage = await restClient.GET(`/mcp/oauth/authorize${query}`, {
          auth: false,
          headers,
        })

        expect(signInPage.headers.get('Location')).toContain('/admin/login')
        expect((await allow({ consent, headers, restClient })).headers.get('Location')).toBe(
          '/admin/mcp/authorize?error=expired',
        )
      }
    })

    test('should only register redirect URIs that keep the code private', async ({
      payload,
      restClient,
    }) => {
      enableOAuth(payload, { type: 'builtin' })
      const registerRedirectURI = (redirectURI: string) =>
        restClient.POST('/mcp/oauth/register', {
          body: JSON.stringify({ client_name: 'Test client', redirect_uris: [redirectURI] }),
        })

      // Web apps, apps listening on the user's computer, and desktop apps with their own scheme
      for (const redirectURI of [
        'https://example.com/callback',
        'http://127.0.0.1:33418/callback',
        'http://[::1]:33418/callback',
        'cursor://anysphere.cursor-retrieval/oauth/callback',
      ]) {
        expect((await registerRedirectURI(redirectURI)).status).toBe(201)
      }

      // Plain http to another computer, which sends the code unencrypted, and browser schemes
      // that run or show content instead of sending the code to an app
      for (const redirectURI of [
        'http://example.com/callback',
        'javascript:alert(1)',
        'data:text/html,hi',
      ]) {
        expect((await registerRedirectURI(redirectURI)).status).toBe(400)
      }
    })
    test('should not send users to the client for invalid sign-in requests', async ({
      payload,
      restClient,
    }) => {
      enableOAuth(payload, { type: 'builtin' })
      // Anyone can register a client with their own site and link to a broken sign-in request
      const { client_id } = await register(restClient)
      const query = `?${new URLSearchParams({
        client_id,
        redirect_uri: redirectURI,
        response_type: 'token',
      })}`

      const response = await restClient.GET(`/mcp/oauth/authorize${query}`, { auth: false })

      expect(response.headers.get('Location')).toBe('/admin/mcp/authorize?error=invalid-link')
    })
    test('should refuse Allow clicks made inside a frame', async ({ payload, restClient }) => {
      enableOAuth(payload, { type: 'builtin' })
      const { client_id } = await register(restClient)
      const query = `?${new URLSearchParams({
        client_id,
        code_challenge: 'challenge',
        code_challenge_method: 'S256',
        redirect_uri: redirectURI,
        response_type: 'code',
      })}`
      const headers = await getBrowserHeaders(restClient)
      const consent = await getConsent({ headers, query, restClient })

      // What browsers send when another site frames the Allow page with an iframe, frame, object
      // or embed element
      for (const fetchDestination of ['iframe', 'frame', 'object', 'embed']) {
        const response = await allow({
          consent,
          headers: { ...headers, 'Sec-Fetch-Dest': fetchDestination },
          restClient,
        })

        expect(response.status).toBe(403)
      }

      // What browsers send when the user clicks Allow on the page itself
      const response = await allow({
        consent,
        headers: { ...headers, 'Sec-Fetch-Dest': 'document' },
        restClient,
      })

      expect(new URL(response.headers.get('Location')!).searchParams.get('code')).toBeTruthy()
    })

    test("should base the login server's issuer on oauth.resource", async ({
      payload,
      restClient,
    }) => {
      enableOAuth(payload, {
        type: 'builtin',
        resource: ({ req }) => `https://${req.headers.get('x-forwarded-host')}/api/mcp`,
      })
      const headers = { 'X-Forwarded-Host': 'mcp.example.com' }

      const metadata = await restClient
        .GET('/mcp/oauth-protected-resource', { auth: false, headers })
        .then((res) => res.json())
      const discovery = await restClient
        .GET('/mcp/oauth/.well-known/openid-configuration', { auth: false, headers })
        .then((res) => res.json())

      expect(metadata.authorization_servers).toEqual(['https://mcp.example.com/api/mcp/oauth'])
      expect(discovery.issuer).toBe('https://mcp.example.com/api/mcp/oauth')
    })

    test('should not ask users the plugin access denies to allow MCP clients', async ({
      payload,
      restClient,
    }) => {
      enableOAuth(payload, { type: 'builtin' })
      setPluginOption({ key: 'access', payload, value: () => false })
      const { client_id } = await register(restClient)
      const query = `?${new URLSearchParams({
        client_id,
        code_challenge: 'challenge',
        code_challenge_method: 'S256',
        redirect_uri: redirectURI,
        response_type: 'code',
      })}`

      const response = await restClient.GET(`/mcp/oauth/authorize${query}`, {
        auth: false,
        headers: await getBrowserHeaders(restClient),
      })

      expect(response.headers.get('Location')).toBe('/admin/mcp/authorize?error=forbidden')
    })

    test('should not issue tokens to users who lost access after the Allow page was shown', async ({
      payload,
      restClient,
    }) => {
      enableOAuth(payload, { type: 'builtin' })
      const { client_id } = await register(restClient)
      const query = `?${new URLSearchParams({
        client_id,
        code_challenge: 'challenge',
        code_challenge_method: 'S256',
        redirect_uri: redirectURI,
        response_type: 'code',
      })}`
      const headers = await getBrowserHeaders(restClient)
      const consent = await getConsent({ headers, query, restClient })
      setPluginOption({ key: 'access', payload, value: () => false })

      const response = await allow({ consent, headers, restClient })

      expect(response.headers.get('Location')).toBe('/admin/mcp/authorize?error=forbidden')
    })

    test('should send users who are not logged in to the admin login', async ({
      payload,
      restClient,
    }) => {
      enableOAuth(payload, { type: 'builtin' })
      const { client_id } = await register(restClient)
      const query = `?${new URLSearchParams({
        client_id,
        code_challenge: 'challenge',
        code_challenge_method: 'S256',
        redirect_uri: redirectURI,
        response_type: 'code',
      })}`

      const response = await restClient.GET(`/mcp/oauth/authorize${query}`, { auth: false })

      expect(response.status).toBe(302)
      expect(response.headers.get('Location')).toBe(
        `/admin/login?redirect=${encodeURIComponent(`/api/mcp/oauth/authorize${query}`)}`,
      )
    })
  })
})
