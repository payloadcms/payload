/**
 * `cloudflare:workers` for tests, which run in Node rather than workerd. The
 * bindings come from wrangler's local platform proxy, which shares the
 * `.wrangler/state` that `pnpm dev` uses.
 *
 * Vitest aliases `cloudflare:workers` to this file (see `vitest.config.mts`), and
 * Playwright maps it through `registerCloudflareWorkers.ts`.
 */
import { getPlatformProxy } from 'wrangler'

// Local bindings only, even for those marked `remote` in wrangler.jsonc
const proxy = await getPlatformProxy<Cloudflare.Env>({ remoteBindings: false })

export const env = proxy.env
