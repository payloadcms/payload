import {
  getAccessResults,
  getCollectionInputSchema,
  getCollectionSchemaInputSchema,
  strictObject,
  z,
} from 'payload'
import { getLLMInstructions } from 'payload/internal'

import { defaultAccess } from '../../../defaultAccess.js'
import { defineCollectionTool } from '../../../defineTool.js'

export const getCollectionSchemaTool = defineCollectionTool({
  access: (args) => {
    const permissions = args.permissions?.collections?.[args.slug]

    return defaultAccess(args) && Boolean(permissions?.create || permissions?.update)
  },
  annotations: {
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
    readOnlyHint: true,
    title: 'Get Collection Schema',
  },
  description:
    'Get the input schema and LLM instructions before creating or updating documents in a collection.',
  input: getCollectionSchemaInputSchema,
  output: strictObject({
    slug: z.string(),
    instructions: z.optional(z.string()),
    schema: z
      .record(z.string(), z.unknown())
      .check(z.describe('JSON Schema for the document data.')),
    upload: z.union([
      z.object({ enabled: z.literal(false) }),
      z.object({
        enabled: z.literal(true),
        filesRequiredOnCreate: z.boolean(),
        maxFileSize: z.optional(z.number()),
        mimeTypes: z.array(z.string()),
        sources: z.array(z.enum(['base64', 'externalURL', 'uploadReference'])),
      }),
    ]),
  }),
}).handler(async ({ slug, authorizedMCP, req }) => {
  const permissions = authorizedMCP.overrideAccess
    ? null
    : (await getAccessResults({ req })).collections?.[slug]

  if (!authorizedMCP.overrideAccess && !permissions?.create && !permissions?.update) {
    return {
      content: [
        {
          type: 'text',
          text: `Error: MCP access to "getCollectionSchema" is not enabled for collection "${slug}"`,
        },
      ],
      isError: true,
    }
  }

  const inputSchema = getCollectionInputSchema({
    collectionSlug: slug,
    req,
    ...(permissions ? { permissions } : {}),
  })

  if (!inputSchema) {
    return {
      content: [{ type: 'text', text: `Error: Collection "${slug}" not found` }],
      isError: true,
    }
  }

  const uploadConfig = req.payload.collections[slug]?.config.upload
  const maxFileSize = req.payload.config.upload.limits?.fileSize
  const upload = uploadConfig
    ? {
        enabled: true,
        filesRequiredOnCreate: uploadConfig.filesRequiredOnCreate !== false,
        mimeTypes: uploadConfig.mimeTypes ?? ['*/*'],
        sources: [
          ...(uploadConfig.pasteURL !== false ? ['externalURL'] : []),
          'base64',
          'uploadReference',
        ],
        ...(typeof maxFileSize === 'number' && Number.isFinite(maxFileSize) ? { maxFileSize } : {}),
      }
    : { enabled: false }

  const instructions = await getLLMInstructions({
    slug,
    type: 'collection',
    overrideAccess: authorizedMCP.overrideAccess,
    req,
  })

  return {
    content: [
      {
        type: 'text',
        text: `Schema for collection "${slug}":\n\`\`\`json\n${JSON.stringify(inputSchema)}\n\`\`\`\nUpload configuration:\n\`\`\`json\n${JSON.stringify(upload)}\n\`\`\``,
      },
      ...(instructions ? [{ type: 'text' as const, text: instructions }] : []),
    ],
    structuredContent: {
      slug,
      schema: inputSchema,
      upload,
      ...(instructions ? { instructions } : {}),
    },
  }
})
