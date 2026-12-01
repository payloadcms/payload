import type { Plugin, ResolvedConfig } from 'vite'

import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { isWorkerdEnvironment, serverEnvironmentNames } from '../serverEnvironments.js'

// `.ts` in the monorepo's sources, `.js` once built
const thisFile = fileURLToPath(import.meta.url)
const runScript = path.join(path.dirname(thisFile), `run${path.extname(thisFile)}`)

// `payload`'s entry sits one level below its root in `src` and `dist`, like `payload.bin()` assumes
const payloadBin = path.resolve(
  path.dirname(createRequire(import.meta.url).resolve('payload')),
  '../bin.js',
)

/**
 * Runs Payload's Node-only dev tasks, the schema push and type generation, when
 * the server runs in workerd (e.g. under the Cloudflare Vite plugin). Payload
 * skips them there (see `isWorkerdRuntime`): the push needs Drizzle Kit, and
 * type generation spawns the CLI. This runs them in a `payload run` child when
 * the dev server starts and when the config changes. The CLI's
 * `cloudflare:workers` shim gives it the same local D1 as the dev server, and
 * requests wait until a run finishes.
 */
export function payloadNodeDevTasks({ payloadConfigPath }: { payloadConfigPath: string }): {
  plugin: Plugin
  /** Runs the tasks again, e.g. after a config change. A no-op unless the server runs in workerd. */
  rerun: () => Promise<void>
} {
  // Set only when the server runs in workerd
  let config: ResolvedConfig | undefined
  let current: Promise<void> = Promise.resolve()
  let queued: Promise<void> | undefined

  const run = async ({ logger, root }: ResolvedConfig): Promise<void> => {
    try {
      const [code] = await once(
        spawn(process.execPath, [payloadBin, 'run', runScript, path.resolve(payloadConfigPath)], {
          // wrangler's `getPlatformProxy()` resolves the local state from the working
          // directory, the Cloudflare plugin from the Vite root
          cwd: root,
          // Push to the local D1 the dev server uses, even if `PAYLOAD_CLOUDFLARE_REMOTE` is set in
          // the shell or a `.env` file, which the CLI's dotenv loading doesn't override
          env: { ...process.env, NODE_ENV: 'development', PAYLOAD_CLOUDFLARE_REMOTE: 'false' },
          stdio: 'inherit',
        }),
        'exit',
      )

      if (code !== 0) {
        logger.error(`payload: the dev tasks exited with code ${code}`, { timestamp: true })
      }
    } catch (error) {
      logger.error(`payload: couldn't run the dev tasks: ${(error as Error).message}`, {
        timestamp: true,
      })
    }
  }

  const rerun = (): Promise<void> => {
    if (!config) {
      return Promise.resolve()
    }

    const resolvedConfig = config

    // A run that hasn't started yet reads the config when it starts, so it covers this change too
    queued ??= current.then(() => {
      queued = undefined
      return run(resolvedConfig)
    })
    current = queued

    return queued
  }

  return {
    plugin: {
      name: 'payload:node-dev-tasks',
      apply: 'serve',
      configResolved(resolvedConfig) {
        config = serverEnvironmentNames.some((name) =>
          isWorkerdEnvironment(resolvedConfig.environments[name]),
        )
          ? resolvedConfig
          : undefined
      },
      configureServer(server) {
        if (!config) {
          return
        }

        void rerun()

        // Registered before the Cloudflare plugin's middleware, which runs the Worker
        server.middlewares.use(async (_req, _res, next) => {
          // A config change can queue another run while this request waits, so wait until none is left
          for (let run = current; ; run = current) {
            await run

            if (run === current) {
              break
            }
          }

          next()
        })
      },
    },
    rerun,
  }
}
