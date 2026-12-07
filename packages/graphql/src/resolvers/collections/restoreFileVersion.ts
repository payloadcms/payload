import type { GraphQLResolveInfo } from 'graphql'
import type { Collection, TypedLocale } from 'payload'

import { restoreFileVersionOperation } from 'payload'

import type { Context } from '../types.js'

import { fileMutationRequest } from '../../utilities/fileMutationRequest.js'

export const restoreFileVersionResolver =
  (collection: Collection) =>
  (
    _: unknown,
    args: { id: number | string; locale: TypedLocale },
    context: Context,
    info: GraphQLResolveInfo,
  ) =>
    restoreFileVersionOperation({
      ...args,
      collection,
      req: fileMutationRequest({ context, info, locale: args.locale }),
    })
