import * as nodeModule from 'node:module'

/**
 * Lets the Payload config import `cloudflare:workers` when the CLI runs in Node.
 *
 * In a Worker, `cloudflare:workers` is a runtime built-in, and under the
 * Cloudflare Vite plugin the config runs inside workerd, so the import just
 * works. The CLI loads the config in plain Node, which rejects the `cloudflare:`
 * scheme. This maps the specifier to a shim backed by wrangler's
 * `getPlatformProxy()`, so one config file works for the app and the CLI.
 *
 * Node only loads the shim, and wrangler only starts a local workerd, if
 * something imports `cloudflare:workers`. Miniflare stops workerd when the CLI exits.
 *
 * `node:module` is imported as a namespace because Bun doesn't export
 * `registerHooks`, and a named import would fail as soon as the CLI is loaded.
 */
export const registerCloudflareWorkersShim = (): void => {
  if (typeof nodeModule.registerHooks !== 'function') {
    return
  }

  const shimURL = new URL('./shim.js', import.meta.url).href

  nodeModule.registerHooks({
    resolve: (specifier, context, nextResolve) =>
      specifier === 'cloudflare:workers'
        ? { shortCircuit: true, url: shimURL }
        : nextResolve(specifier, context),
  })
}
