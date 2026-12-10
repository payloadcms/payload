import type { GraphQLResolveInfo } from 'graphql'
import type { PayloadRequest, SelectType } from 'payload'

export type Context = {
  fileMutationRequests?: WeakMap<GraphQLResolveInfo['path'], PayloadRequest>
  headers: {
    [key: string]: string
  }
  req: PayloadRequest
  select: SelectType
}
