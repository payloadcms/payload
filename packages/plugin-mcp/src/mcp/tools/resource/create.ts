import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { JSONSchema4 } from 'json-schema'
import type { PayloadRequest, SelectType, TypedUser } from 'payload'

import { hasDraftsEnabled, hasDraftValidationEnabled } from 'payload/shared'
import { z } from 'zod'

import type { MCPPluginConfig } from '../../../types.js'

import { toCamelCase } from '../../../utils/camelCase.js'
import {
  getCollectionVirtualFieldNames,
  stripVirtualFields,
} from '../../../utils/getVirtualFieldNames.js'
import { convertCollectionSchemaToZod } from '../../../utils/schemaConversion/convertCollectionSchemaToZod.js'
import { transformPointDataToPayload } from '../../../utils/transformPointDataToPayload.js'
import { toolSchemas } from '../schemas.js'
export const createResourceTool = (
  server: McpServer,
  req: PayloadRequest,
  user: TypedUser,
  verboseLogs: boolean,
  collectionSlug: string,
  collections: MCPPluginConfig['collections'],
  schema: JSONSchema4,
) => {
  const errorResponse = (errorMessage: string) => {
    const response = {
      content: [
        {
          type: 'text' as const,
          text: `Error creating resource in collection "${collectionSlug}": ${errorMessage}`,
        },
      ],
    }

    return (collections?.[collectionSlug]?.overrideResponse?.(response, {}, req) || response) as {
      content: Array<{
        text: string
        type: 'text'
      }>
    }
  }

  const tool = async (
    data: string,
    depth: number = 0,
    draft: boolean,
    locale?: string,
    fallbackLocale?: string,
    select?: Record<string, unknown>,
  ): Promise<{
    content: Array<{
      text: string
      type: 'text'
    }>
  }> => {
    const payload = req.payload

    if (verboseLogs) {
      payload.logger.info(
        `[payload-mcp] Creating resource in collection: ${collectionSlug}${locale ? ` with locale: ${locale}` : ''}`,
      )
    }

    try {
      // Parse the data JSON
      let parsedData: Record<string, unknown>
      try {
        parsedData = JSON.parse(data)

        // Transform point fields from object format to tuple array
        parsedData = transformPointDataToPayload(parsedData)

        const virtualFieldNames = getCollectionVirtualFieldNames(payload.config, collectionSlug)
        parsedData = stripVirtualFields(parsedData, virtualFieldNames)

        if (verboseLogs) {
          payload.logger.info(
            `[payload-mcp] Parsed data for ${collectionSlug}: ${JSON.stringify(parsedData)}`,
          )
        }
      } catch (_parseError) {
        payload.logger.error(`[payload-mcp] Invalid JSON data provided: ${data}`)
        return {
          content: [{ type: 'text' as const, text: 'Error: Invalid JSON data provided' }],
        }
      }

      // Create the resource
      const result = await payload.create({
        collection: collectionSlug,
        data: parsedData,
        depth,
        draft,
        overrideAccess: false,
        req,
        user,
        ...(locale && { locale }),
        ...(fallbackLocale && { fallbackLocale }),
        ...(select && { select: select as SelectType }),
      })

      if (verboseLogs) {
        payload.logger.info(
          `[payload-mcp] Successfully created resource in ${collectionSlug} with ID: ${result.id}`,
        )
      }

      const response = {
        content: [
          {
            type: 'text' as const,
            text: `Resource created successfully in collection "${collectionSlug}"!
Created resource:
\`\`\`json
${JSON.stringify(result)}
\`\`\``,
          },
        ],
      }

      return (collections?.[collectionSlug]?.overrideResponse?.(response, result, req) ||
        response) as {
        content: Array<{
          text: string
          type: 'text'
        }>
      }
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : 'Unknown error'
      payload.logger.error(
        `[payload-mcp] Error creating resource in ${collectionSlug}: ${errorMessage}`,
      )

      return errorResponse(errorMessage)
    }
  }

  if (collections?.[collectionSlug]?.enabled) {
    // The tool's own parameters replace collection fields of the same name
    const convertedFields = convertCollectionSchemaToZod(schema).omit({
      depth: true,
      draft: true,
      fallbackLocale: true,
      locale: true,
      select: true,
    })
    const collectionConfig = req.payload.collections[collectionSlug]?.config
    const requiredFieldNames = Object.keys(convertedFields.shape).filter(
      (name) => !convertedFields.shape[name]?.isOptional(),
    )
    // Payload skips validation when saving a draft, so a draft may leave out
    // required fields, nested ones included. Anything else is still checked
    // against the full schema.
    const draftsMayOmitRequiredFields =
      collectionConfig !== undefined &&
      hasDraftsEnabled(collectionConfig) &&
      !hasDraftValidationEnabled(collectionConfig)

    // Create a new schema that combines the converted fields with create-specific parameters
    const createResourceSchema = z.object({
      ...(draftsMayOmitRequiredFields
        ? convertedFields.deepPartial().shape
        : convertedFields.shape),
      depth: z
        .number()
        .int()
        .min(0)
        .max(10)
        .optional()
        .default(0)
        .describe('How many levels deep to populate relationships in response'),
      draft: z
        .boolean()
        .optional()
        .default(false)
        .describe(
          draftsMayOmitRequiredFields && requiredFieldNames.length > 0
            ? `Whether to create the document as a draft. A draft may leave out required fields (${requiredFieldNames.join(', ')})`
            : 'Whether to create the document as a draft',
        ),
      fallbackLocale: z
        .string()
        .optional()
        .describe('Optional: fallback locale code to use when requested locale is not available'),
      locale: z
        .string()
        .optional()
        .describe(
          'Optional: locale code to create the document in (e.g., "en", "es"). Defaults to the default locale',
        ),
      select: z
        .record(z.string(), z.unknown())
        .optional()
        .describe(
          'Optional: define exactly which fields you\'d like to return in the response, e.g., {"title": true}',
        ),
    })

    server.registerTool(
      `create${collectionSlug.charAt(0).toUpperCase() + toCamelCase(collectionSlug).slice(1)}`,
      {
        description: `${collections?.[collectionSlug]?.description || toolSchemas.createResource.description.trim()}`,
        inputSchema: createResourceSchema.shape,
      },
      async (params: Record<string, unknown>) => {
        const { depth, draft, fallbackLocale, locale, select, ...fieldData } = params

        if (draftsMayOmitRequiredFields && !draft) {
          const result = convertedFields.safeParse(fieldData)

          if (!result.success) {
            const issues = result.error.issues
              .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
              .join(', ')

            return {
              ...errorResponse(
                `${issues}. Set draft to true to save a draft without required fields.`,
              ),
              isError: true,
            }
          }
        }

        const data = JSON.stringify(fieldData)
        return await tool(
          data,
          depth as number,
          draft as boolean,
          locale as string | undefined,
          fallbackLocale as string | undefined,
          select as Record<string, unknown> | undefined,
        )
      },
    )
  }
}
