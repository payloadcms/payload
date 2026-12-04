/**
 * Stands in for `cloudflare:workers` when the CLI runs in Node (see
 * `registerCloudflareWorkersShim`). The bindings come from wrangler's
 * `getPlatformProxy()`, which reads the project's wrangler config and
 * `.dev.vars` and shares `.wrangler/state` with `wrangler dev` and the
 * Cloudflare Vite plugin.
 */
import { pathToFileURL } from 'node:url'

import { resolveFrom } from '../../../utilities/dependencies/resolveFrom.js'

type Wrangler = {
  getPlatformProxy: (options: { environment?: string; remoteBindings?: boolean }) => Promise<{
    ctx: { waitUntil: (promise: Promise<unknown>) => void }
    env: Record<string, unknown>
  }>
}

// wrangler is the project's dependency, not Payload's
const wranglerPath = resolveFrom(process.cwd(), 'wrangler', true)

if (!wranglerPath) {
  throw new Error(
    'Your Payload config imports `cloudflare:workers`, which the Payload CLI provides through wrangler. Install `wrangler` in your project to run the CLI against your Worker bindings.',
  )
}

const { getPlatformProxy } = (await import(pathToFileURL(wranglerPath).href)) as Wrangler

const proxy = await getPlatformProxy({
  environment: process.env.CLOUDFLARE_ENV,
  // Local bindings by default, like `vite dev`. Set to use the bindings marked
  // `remote: true` in the wrangler config, e.g. to migrate the deployed D1.
  remoteBindings: process.env.PAYLOAD_CLOUDFLARE_REMOTE === 'true',
})

export const env = proxy.env

export const waitUntil = proxy.ctx.waitUntil.bind(proxy.ctx)
