import type { DrizzleAdapter } from '@payloadcms/drizzle'
import type { Destroy } from 'payload'

import { destroy as destroyDrizzle } from '@payloadcms/drizzle'

import type { SQLiteAdapter } from './types.js'

export const destroy: Destroy = async function destroy(
  this: SQLiteAdapter,
  { hotReload } = { hotReload: false },
) {
  await destroyDrizzle.call(this as unknown as DrizzleAdapter)

  // `connect` reuses the client after a hot reload. Closing it would also drop in-memory databases.
  if (hotReload || !this.client) {
    return
  }

  this.client.close()
  // @ts-expect-error - unset like in the adapter init, so `connect` creates a new client
  this.client = undefined
}
