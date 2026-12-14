import * as z from 'zod/mini'

import type { Endpoint } from '../../config/types.js'
import type { PayloadRequest } from '../../types/index.js'
import type { UploadEdits } from '../types.js'

import { APIError } from '../../errors/index.js'
import {
  dataSchema,
  draftSchema,
  localeSchema,
  publishAllLocalesSchema,
} from '../../utilities/sharedInputSchemas.js'
import {
  cancelUploadSession,
  clearUploadSessionIntent,
  completeUploadSession,
  completeUploadSessionStorage,
  createUploadSession,
  getUploadSession,
  getUploadSessionInstructions,
  listUploadSessions,
  setUploadSessionIntent,
} from './operations.js'

/**
 * Purpose-built session routes. They are collection endpoints on the internal sessions
 * collection, so they are matched before (and shadow) the generic CRUD routes, which are closed
 * through deny-all access.
 */
export const uploadSessionEndpoints: Endpoint[] = [
  {
    handler: async (req) => {
      const body = await parseBody({
        message: 'Invalid upload session request.',
        req,
        schema: createBodySchema,
      })

      return Response.json(await createUploadSession({ ...body, req }), { status: 201 })
    },
    method: 'post',
    path: '/',
  },
  {
    handler: async (req) => Response.json({ docs: await listUploadSessions({ req }) }),
    method: 'get',
    path: '/',
  },
  {
    handler: async (req) =>
      Response.json(await getUploadSession({ id: getSessionID({ req }), req })),
    method: 'get',
    path: '/:id',
  },
  {
    handler: async (req) =>
      Response.json(await getUploadSessionInstructions({ id: getSessionID({ req }), req })),
    method: 'post',
    path: '/:id/instructions',
  },
  {
    handler: async (req) =>
      toCompletionResponse(await completeUploadSessionStorage({ id: getSessionID({ req }), req })),
    method: 'post',
    path: '/:id/storage',
  },
  {
    handler: async (req) => {
      const body = await parseBody({
        message: 'Invalid upload session intent request.',
        req,
        schema: intentBodySchema,
      })

      return Response.json(
        await setUploadSessionIntent({ ...body, id: getSessionID({ req }), req }),
      )
    },
    // POST, not PUT: older generated Next.js route files do not export a PUT handler.
    method: 'post',
    path: '/:id/intent',
  },
  {
    handler: async (req) =>
      Response.json(await clearUploadSessionIntent({ id: getSessionID({ req }), req })),
    method: 'delete',
    path: '/:id/intent',
  },
  {
    handler: async (req) => {
      // The body is optional: without `data` the stored intent is used.
      const body = await parseBody({
        isOptional: true,
        message: 'Invalid upload session completion request.',
        req,
        schema: completeBodySchema,
      })

      return toCompletionResponse(
        await completeUploadSession({ ...body, id: getSessionID({ req }), req }),
      )
    },
    method: 'post',
    path: '/:id/complete',
  },
  {
    handler: async (req) =>
      Response.json(await cancelUploadSession({ id: getSessionID({ req }), req })),
    method: 'delete',
    path: '/:id',
  },
]

const getSessionID = ({ req }: { req: PayloadRequest }): string => {
  const id = req.routeParams?.id

  if (typeof id !== 'string' && typeof id !== 'number') {
    throw new APIError('Missing upload session ID.', 400)
  }

  return String(id)
}

const readJSONBody = async ({
  isOptional = false,
  req,
}: {
  isOptional?: boolean
  req: PayloadRequest
}): Promise<unknown> => {
  const text = req.text ? await req.text() : ''

  if (!text) {
    if (isOptional) {
      return {}
    }

    throw new APIError('Content-Type expected to be application/json', 400)
  }

  try {
    return JSON.parse(text)
  } catch {
    throw new APIError('Invalid JSON body.', 400)
  }
}

const createBodySchema = z.object({
  collectionSlug: z.string(),
  docPrefix: z.optional(z.string()),
  file: z.object({
    filename: z.string(),
    lastModified: z.optional(z.int()),
    mimeType: z.string(),
    size: z.int().check(z.positive()),
  }),
  operation: z.enum(['create', 'update']),
  targetID: z.optional(z.string()),
})

/** Request options of the original save; see `UploadSessionSaveOptions`. */
const saveOptionsSchema = z.object({
  fallbackLocale: z.optional(z.string()),
  locale: localeSchema,
  publishAllLocales: publishAllLocalesSchema,
  uploadEdits: z.optional(
    z.custom<UploadEdits>(
      (value) => typeof value === 'object' && value !== null && !Array.isArray(value),
    ),
  ),
})

const completeBodySchema = z.object({
  data: z.optional(dataSchema),
  draft: draftSchema,
  options: z.optional(saveOptionsSchema),
})

const intentBodySchema = z.extend(completeBodySchema, { data: dataSchema })

/** Reads the JSON body and validates it, answering 400 with `message` when the shape is invalid. */
const parseBody = async <TSchema extends z.ZodMiniType>({
  isOptional,
  message,
  req,
  schema,
}: {
  isOptional?: boolean
  message: string
  req: PayloadRequest
  schema: TSchema
}): Promise<z.output<TSchema>> => {
  const result = z.safeParse(schema, await readJSONBody({ isOptional, req }))

  if (!result.success) {
    throw new APIError(message, 400)
  }

  return result.data
}

/** A 202 while the provider is still committing the upload in steps, so the browser calls again. */
const toCompletionResponse = (result: object): Response =>
  Response.json(result, { status: 'committing' in result ? 202 : 200 })
