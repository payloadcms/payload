import type { Endpoint, PayloadHandler } from '../config/types.js'
import type { CollectionSlug, GlobalSlug } from '../index.js'
import type { PayloadRequest } from '../types/index.js'
import type { ReferenceSourceAddress } from './read.js'
import type { ReplaceReferencesOptions } from './replace.js'

import { referenceConfirmationHandler } from '../collections/endpoints/referenceConfirmation.js'
import { APIError } from '../errors/index.js'
import { getRequestCollectionWithID } from '../utilities/getRequestEntity.js'
import { headersWithCors } from '../utilities/headersWithCors.js'
import { parseDocumentID } from '../utilities/parseDocumentID.js'
import { wrapInternalEndpoints } from '../utilities/wrapInternalEndpoints.js'
import { findReferenceOccurrences, findReferences } from './read.js'
import { replaceReferences } from './replace.js'

function targetOptions(req: PayloadRequest) {
  const { id, collection } = getRequestCollectionWithID(req)
  const { limit, page, sourceCollection, status } = req.query
  if (status !== undefined && status !== 'draft' && status !== 'published') {
    throw new APIError('Invalid reference status.', 400)
  }
  return {
    id,
    collection: collection.config.slug,
    limit: limit === undefined ? undefined : Number(limit),
    overrideAccess: false,
    page: page === undefined ? undefined : Number(page),
    req,
    sourceCollection:
      typeof sourceCollection === 'string' ? (sourceCollection as CollectionSlug) : undefined,
    status: status as 'draft' | 'published' | undefined,
  }
}

function sourceAddress(req: PayloadRequest): ReferenceSourceAddress {
  const { sourceCollection, sourceGlobal, sourceID, sourceType } = req.query
  if (sourceType === 'global' && typeof sourceGlobal === 'string') {
    return { type: 'global', global: sourceGlobal as GlobalSlug }
  }
  if (
    sourceType === 'collection' &&
    typeof sourceCollection === 'string' &&
    (typeof sourceID === 'number' || typeof sourceID === 'string')
  ) {
    return {
      id: parseDocumentID({
        id: sourceID,
        collectionSlug: sourceCollection as CollectionSlug,
        payload: req.payload,
      }),
      type: 'collection',
      collection: sourceCollection as CollectionSlug,
    }
  }
  throw new APIError('Specify a collection and document ID, or a global slug.', 400)
}

function response(req: PayloadRequest, result: unknown) {
  return Response.json(result, { headers: headersWithCors({ headers: new Headers(), req }) })
}

const findHandler: PayloadHandler = async (req) =>
  response(
    req,
    await findReferences(req.payload, {
      ...targetOptions(req),
      includeLocaleSummary: req.query.includeLocaleSummary === 'true',
    }),
  )
const occurrencesHandler: PayloadHandler = async (req) =>
  response(
    req,
    await findReferenceOccurrences(req.payload, {
      ...targetOptions(req),
      source: sourceAddress(req),
    }),
  )
const replaceHandler: PayloadHandler = async (req) => {
  const { id, collection } = getRequestCollectionWithID(req)
  const body: Partial<ReplaceReferencesOptions> = req.data ?? {}
  if (!body.to || !body.selections) {
    throw new APIError('Specify a replacement target and source selections.', 400)
  }
  return response(
    req,
    await replaceReferences(req.payload, {
      dryRun: body.dryRun,
      from: { id, collection: collection.config.slug },
      overrideAccess: false,
      req,
      selections: body.selections,
      to: body.to,
    }),
  )
}

export const referenceEndpoints: Endpoint[] = wrapInternalEndpoints([
  { handler: referenceConfirmationHandler, method: 'get', path: '/:id/reference-confirmation' },
  { handler: findHandler, method: 'get', path: '/:id/references' },
  { handler: occurrencesHandler, method: 'get', path: '/:id/references/occurrences' },
  { handler: replaceHandler, method: 'post', path: '/:id/references/replace' },
])
