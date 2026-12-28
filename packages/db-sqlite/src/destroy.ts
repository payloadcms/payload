import type { Destroy } from 'payload'

import { destroy as destroyDrizzleAdapter } from '@payloadcms/drizzle'

import type { SQLiteAdapter } from './types.js'

export const destroy: Destroy = async function destroy(
  this: SQLiteAdapter,
  args?: { hotReload?: boolean },
) {
  await destroyDrizzleAdapter.call(this)

  if (!args?.hotReload && this.client) {
    this.client.close()
    this.client = undefined as unknown as SQLiteAdapter['client']
  }
}
