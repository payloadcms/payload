import type { Collection } from 'payload'

import { isolateObjectProperty, restoreFileVersionOperation } from 'payload'

import type { Context } from '../types.js'

export const restoreFileVersionResolver =
  (collection: Collection) =>
  (_: unknown, args: { id: number | string; locale: string }, context: Context) =>
    restoreFileVersionOperation({
      ...args,
      collection,
      req: isolateObjectProperty(context.req, 'transactionID'),
    })
