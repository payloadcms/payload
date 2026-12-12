import type { GraphQLResolveInfo } from 'graphql'
import type { PayloadRequest } from 'payload'

import { getDataLoader, isolateObjectProperty } from 'payload'

import type { Context } from '../resolvers/types.js'

/** Nested fields share the request of their own root mutation, including aliased mutations. */
export function fileMutationRequest({
  context,
  info,
  locale,
}: {
  context: Context
  info: GraphQLResolveInfo
  locale?: PayloadRequest['locale']
}): PayloadRequest {
  const req = isolateObjectProperty(context.req, [
    'locale',
    'fallbackLocale',
    'transactionID',
    'payloadDataLoader',
  ])
  req.locale = locale ?? req.locale
  req.payloadDataLoader = getDataLoader(req)
  context.fileMutationRequests ??= new WeakMap()
  context.fileMutationRequests.set(info.path, req)
  return req
}

export function getFieldRequest({
  context,
  info,
}: {
  context: Context
  info: GraphQLResolveInfo
}): PayloadRequest {
  const requests = context.fileMutationRequests
  if (!requests) {
    return context.req
  }
  let path = info.path
  while (path.prev) {
    path = path.prev
  }
  return requests.get(path) ?? context.req
}
