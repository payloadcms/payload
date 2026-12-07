import type { Collection } from 'payload'

import { isolateObjectProperty, renameFileOperation } from 'payload'

import type { Context } from '../types.js'

export const renameFileResolver =
  (collection: Collection) =>
  async (
    _: unknown,
    args: { draft?: boolean; filename: string; id: number | string; locale?: string },
    context: Context,
  ) => {
    const req = isolateObjectProperty(context.req, ['locale', 'transactionID'])
    if (args.locale) {
      req.locale = args.locale
    }
    return renameFileOperation({
      id: args.id,
      collection,
      draft: args.draft,
      filename: args.filename,
      req,
    })
  }
