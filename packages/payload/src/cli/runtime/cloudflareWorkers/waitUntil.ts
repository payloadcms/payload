const pendingKey: unique symbol = Symbol.for('payload.cli.waitUntil.pending')

type GlobalWithPending = { [pendingKey]?: Set<Promise<void>> } & typeof globalThis

/**
 * The CLI and the shim load this file as separate module instances (`payload`'s
 * bin imports the CLI with tsx, which namespaces its module URLs, while the shim
 * loads from a plain URL), so the pending promises live on `globalThis`.
 */
const getPending = (): Set<Promise<void>> => {
  const global: GlobalWithPending = globalThis

  return (global[pendingKey] ??= new Set())
}

/**
 * `waitUntil` from `cloudflare:workers` for the CLI. wrangler's platform proxy
 * ignores `ctx.waitUntil`, and the CLI exits once a command finishes, so this
 * keeps the promise until it settles and the CLI waits for it before exiting,
 * like a Worker does after its response. Takes the promise positionally to
 * match the Workers API.
 */
export const waitUntil = (promise: Promise<unknown>): void => {
  const pending = getPending()

  const tracked: Promise<void> = Promise.resolve(promise)
    .then(
      () => undefined,
      // Like a Worker, log the failure without failing the command
      // eslint-disable-next-line no-console
      (error: unknown) => console.error(error),
    )
    .finally(() => pending.delete(tracked))

  pending.add(tracked)
}

/** Waits for every promise passed to `waitUntil`, including ones it adds while waiting. */
export const waitForPendingWork = async (): Promise<void> => {
  const pending = getPending()

  while (pending.size > 0) {
    await Promise.all(pending)
  }
}
