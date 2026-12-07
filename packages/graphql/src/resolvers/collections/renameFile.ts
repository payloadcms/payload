import type { GraphQLResolveInfo } from 'graphql'
import type { Collection } from 'payload'

import { renameFileOperation } from 'payload'

import type { Context } from '../types.js'

import { fileMutationRequest } from '../../utilities/fileMutationRequest.js'

export const renameFileResolver =
  (collection: Collection) =>
  async (
    _: unknown,
    args: { draft?: boolean; filename: string; id: number | string; locale?: string },
    context: Context,
    info: GraphQLResolveInfo,
  ) => {
    const req = fileMutationRequest({ context, info, locale: args.locale })
    return renameFileOperation({
      id: args.id,
      collection,
      draft: args.draft,
      filename: args.filename,
      req,
    })
  }
