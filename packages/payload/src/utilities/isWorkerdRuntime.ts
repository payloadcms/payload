/**
 * Whether this code runs in workerd, Cloudflare's runtime: a deployed Worker,
 * `wrangler dev`, or the Cloudflare Vite plugin's dev server.
 *
 * workerd has no `child_process` and can't load packages from disk, so Payload
 * skips its Node-only dev tasks there (spawning the CLI and the schema push).
 * Framework adapters run them from Node instead.
 */
export const isWorkerdRuntime = (): boolean =>
  typeof navigator !== 'undefined' && navigator.userAgent === 'Cloudflare-Workers'
