/**
 * Stands in for `cloudflare:workers` when the CLI runs in Node (see
 * `registerCloudflareWorkersShim`). The bindings come from wrangler's
 * `getPlatformProxy()`, which reads the project's wrangler config and
 * `.dev.vars` and shares `.wrangler/state` with `wrangler dev` and the
 * Cloudflare Vite plugin.
 */
import path from 'node:path'
import { pathToFileURL } from 'node:url'

import { resolveFrom } from '../../../utilities/dependencies/resolveFrom.js'

type Wrangler = {
  getPlatformProxy: (options: {
    environment?: string
    persist?: { path: string }
    remoteBindings?: boolean
  }) => Promise<{ env: Record<string, unknown> }>
}

// wrangler is the project's dependency, not Payload's. Resolved from the working directory,
// where `getPlatformProxy()` also looks for the wrangler config, `.dev.vars` and local state.
const wranglerPath = resolveFrom(process.cwd(), 'wrangler', true)

if (!wranglerPath) {
  throw new Error(
    "Your Payload config imports `cloudflare:workers`, which the Payload CLI provides through wrangler, but wrangler wasn't found from the working directory. Install `wrangler` in your project and run the CLI from the directory with your wrangler config.",
  )
}

const { getPlatformProxy } = (await import(pathToFileURL(wranglerPath).href)) as Wrangler

// Set when the dev server keeps its local state somewhere other than `.wrangler/state`, e.g. to
// the Cloudflare Vite plugin's `persistState.path`. Like `wrangler dev --persist-to`, it's
// relative to the working directory, and wrangler's proxy takes the `v3` directory inside it.
const persistTo = process.env.PAYLOAD_CLOUDFLARE_PERSIST_TO

const proxy = await getPlatformProxy({
  environment: process.env.CLOUDFLARE_ENV,
  persist: persistTo ? { path: path.resolve(persistTo, 'v3') } : undefined,
  // Local bindings by default, like `vite dev`. Set to use the bindings marked
  // `remote: true` in the wrangler config, e.g. to migrate the deployed D1.
  remoteBindings: process.env.PAYLOAD_CLOUDFLARE_REMOTE === 'true',
})

export const env = proxy.env

export { waitUntil } from './waitUntil.js'
