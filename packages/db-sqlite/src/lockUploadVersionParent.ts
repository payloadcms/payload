import type { BaseDatabaseAdapter } from 'payload'

import { lockUploadVersionParent as lockParent } from '@payloadcms/drizzle'
import { drizzle } from 'drizzle-orm/libsql'

import type { SQLiteAdapter } from './types.js'

export const lockUploadVersionParent: NonNullable<BaseDatabaseAdapter['lockUploadVersionParent']> =
  async function (this: SQLiteAdapter, args) {
    if (await args.req.transactionID) {
      return lockParent.call(this, args)
    }
    // Start the native transaction before attempting to claim the writer. A failed BEGIN IMMEDIATE
    // leaves a busy statement on libSQL's shared connection and can prevent the next save committing.
    const client = this.client
    const transactions = new Proxy(client, {
      get(target, key) {
        if (key === 'transaction') {
          return () => client.transaction('deferred')
        }
        const value = Reflect.get(target, key, target)
        return typeof value === 'function' ? value.bind(target) : value
      },
    })
    return lockParent.call(
      { ...this, drizzle: drizzle(transactions, { schema: this.schema }) },
      args,
    )
  }
