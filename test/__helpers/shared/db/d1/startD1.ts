import type { D1Database } from '@cloudflare/workers-types'

import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { getPlatformProxy } from 'wrangler'

const dirname = path.dirname(fileURLToPath(import.meta.url))

declare global {
  // Read by the generated `test/databaseAdapter.js` when `PAYLOAD_DATABASE=d1`.
  var d1: D1Database | undefined
}

/**
 * Starts an in-memory D1 database through wrangler's local Miniflare runtime and exposes its
 * binding as `global.d1`. Nothing stops it explicitly: Miniflare kills its `workerd` process when
 * the test process exits, which happens after Payload is destroyed, so shutdown can still query it.
 */
export async function startD1(): Promise<void> {
  const proxy = await getPlatformProxy<{ D1: D1Database }>({
    configPath: path.resolve(dirname, 'wrangler.jsonc'),
    persist: false,
  })

  global.d1 = proxy.env.D1
}
