import type { PayloadHandler, PayloadRequest } from 'payload'

import {
  createMcpHandler,
  isLegacyRequest,
  readRequestBody,
  WebStandardStreamableHTTPServerTransport,
} from '@modelcontextprotocol/server'
import { APIError } from 'payload'

import { buildMcpServer } from '../mcp/buildMcpServer.js'
import { getLogger } from '../utils/getLogger.js'
import { getPluginConfig } from '../utils/getPluginConfig.js'
import { getAuthorizedMCP } from './access.js'
import { getMCPResource, oauthChallenge } from './oauth.js'

export const mcpEndpoint: PayloadHandler = async (req) => {
  if (!req.url) {
    throw new APIError('Missing request URL', 400)
  }

  req.payloadAPI = 'MCP' as const
  // Lets auth strategies check that an OAuth access token was issued for this MCP server
  req.context.mcp = { resource: getMCPResource({ req }) }

  const pluginConfig = getPluginConfig({ config: req.payload.config })
  const overrideAccessParam = new URL(req.url).searchParams.get('overrideAccess')

  if (overrideAccessParam !== null && process.env.NODE_ENV !== 'development') {
    throw new APIError('MCP overrideAccess is only available in development.', 400)
  }

  let overrideAccess = false
  if (overrideAccessParam === 'true') {
    overrideAccess = true
  } else if (overrideAccessParam !== null && overrideAccessParam !== 'false') {
    throw new APIError('MCP overrideAccess must be "true" or "false".', 400)
  }

  const authorizedMCP = await getAuthorizedMCP({ isHTTP: true, overrideAccess, req })

  // Clients like Codex send a GET first to find out where to sign in, so this comes before the
  // GET check
  if (pluginConfig.oauth && !req.user) {
    return oauthChallenge({ req })
  }

  // Streamable HTTP's optional server-to-client stream. We don't offer one, so answer 405 per
  // spec, and clients skip it
  if (req.method === 'GET') {
    return new Response(null, { headers: { Allow: 'POST' }, status: 405 })
  }

  const maxRequestBodySize = pluginConfig.mcp?.maxRequestBodySize
  // Payload augments the original web-standard Request in place.
  const mcpRequest = req as PayloadRequest & Request
  const parsedBody = await parseRequestBody({ maxRequestBodySize, request: mcpRequest })

  // Keep the old JSON-only, stateless behavior because the SDK's 2025 fallback uses SSE.
  if (await isLegacyRequest(mcpRequest, parsedBody, { maxRequestBodySize })) {
    const server = buildMcpServer({ authorizedMCP, pluginConfig, req })
    const transport = new WebStandardStreamableHTTPServerTransport({
      enableJsonResponse: true,
      maxRequestBodySize,
      sessionIdGenerator: undefined, // stateless mode
    })
    transport.onerror = (err) => {
      req.payload.logger.error({ err, msg: 'Error serving legacy MCP request' })
    }

    try {
      await server.connect(transport)
      return await transport.handleRequest(mcpRequest, { parsedBody })
    } finally {
      await server.close().catch((err) => {
        req.payload.logger.error({ err, msg: 'Error closing MCP server' })
      })
    }
  }

  // Built per request, not cached at module level, so the endpoint stays stateless on serverless
  // platforms where module state doesn't survive between requests.
  const logger = getLogger({ payload: req.payload })
  const handler = createMcpHandler(() => buildMcpServer({ authorizedMCP, pluginConfig, req }), {
    legacy: 'reject',
    // The handler warns on creation that `responseMode: 'json'` drops notifications sent before a
    // tool's result. We chose that on purpose and users can't change it, so log it at debug.
    logger: {
      debug: (...args) => logger.debug(args.join(' ')),
      warn: (...args) => logger.debug(args.join(' ')),
    },
    maxRequestBodySize,
    // SDK subscriptions always use SSE, so disable them to keep every response JSON-only.
    maxSubscriptions: 0,
    onerror: (err) => {
      req.payload.logger.error({ err, msg: 'Error serving modern MCP request' })
    },
    responseMode: 'json',
  })

  try {
    return await handler.fetch(mcpRequest, { parsedBody })
  } finally {
    await handler.close().catch((err) => {
      req.payload.logger.error({ err, msg: 'Error closing modern MCP handler' })
    })
  }
}

/**
 * Parses a POST body once so the era check and the SDK handler can share it. The SDK
 * skips its size limit for a pre-parsed body, so this reads with the same limit. It reads
 * a clone and returns `undefined` for any body the SDK should reject (too large, unreadable,
 * or not JSON), leaving the original request for the SDK to read and answer.
 */
const parseRequestBody = async ({
  maxRequestBodySize,
  request,
}: {
  maxRequestBodySize?: number
  request: Request
}): Promise<unknown> => {
  if (request.method.toUpperCase() !== 'POST') {
    return undefined
  }

  try {
    const body = await readRequestBody(request.clone(), maxRequestBodySize)
    return body.tooLarge ? undefined : JSON.parse(body.text)
  } catch {
    return undefined
  }
}
