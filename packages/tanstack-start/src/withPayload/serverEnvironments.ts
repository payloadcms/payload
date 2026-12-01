import type { EnvironmentOptions, Plugin } from 'vite'

/** The Vite environments that run Payload's server code. */
export const serverEnvironmentNames = ['rsc', 'ssr']

/**
 * Whether an environment's code runs in workerd, Cloudflare's runtime. The
 * Cloudflare Vite plugin adds the `workerd` resolve condition to every Worker
 * environment it owns, child environments included, so the condition is the
 * signal regardless of how the environments are named.
 */
export function isWorkerdEnvironment(config: EnvironmentOptions | undefined): boolean {
  return config?.resolve?.conditions?.includes('workerd') ?? false
}

/**
 * Applies Payload's externals to the `rsc` and `ssr` environments, except where
 * they run in workerd.
 *
 * Externals let Node load server packages from `node_modules` at runtime. workerd
 * can't load anything from disk, so a Worker environment has to bundle the whole
 * server graph, in dev and in the build. The Cloudflare Vite plugin rejects
 * `resolve.external` on Worker environments for the same reason.
 *
 * This runs per environment, after every plugin's `config` hook, so it sees the
 * options the Cloudflare plugin adds. Top-level `ssr.external` can't be used for
 * this: Vite merges it into the `ssr` environment before `configEnvironment` runs.
 */
export function payloadServerEnvironments({
  buildExternal,
  devExternal,
  isBuild,
  noExternal,
}: {
  /** Externalized by the production build of both environments. */
  buildExternal: string[]
  /** Externalized by dev serve of both environments. */
  devExternal: string[]
  isBuild: boolean
  noExternal: Array<RegExp | string>
}): Plugin {
  return {
    name: 'payload:server-environments',
    configEnvironment(name, config) {
      if (!serverEnvironmentNames.includes(name) || isWorkerdEnvironment(config)) {
        return
      }

      return {
        build: { rollupOptions: { external: buildExternal } },
        resolve: {
          // The build externalizes package boundaries in `ssr` through `resolve`
          // and in `rsc` through Rollup only.
          external: isBuild ? (name === 'ssr' ? buildExternal : undefined) : devExternal,
          noExternal,
        },
      }
    },
    enforce: 'post',
  }
}
