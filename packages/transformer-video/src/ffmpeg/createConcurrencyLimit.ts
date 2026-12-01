export type ConcurrencyLimit = <T>(args: {
  run: () => Promise<T>
  signal: AbortSignal
}) => Promise<T>

/**
 * Runs at most `maxConcurrent` tasks at once. The others wait in order. A task whose signal is
 * aborted while it waits leaves the queue and does not run.
 */
export function createConcurrencyLimit({
  maxConcurrent,
}: {
  maxConcurrent: number
}): ConcurrencyLimit {
  let running = 0
  const waiting: (() => void)[] = []

  // A finished task gives its slot straight to the next waiting task, so a new task cannot take the
  // slot between the two.
  const release = () => {
    const next = waiting.shift()

    if (next) {
      next()
    } else {
      running -= 1
    }
  }

  const waitForSlot = ({ signal }: { signal: AbortSignal }) =>
    new Promise<void>((resolve, reject) => {
      const start = () => {
        signal.removeEventListener('abort', onAbort)
        resolve()
      }
      const onAbort = () => {
        waiting.splice(waiting.indexOf(start), 1)
        reject(signal.reason instanceof Error ? signal.reason : new Error('The task was aborted.'))
      }

      waiting.push(start)
      signal.addEventListener('abort', onAbort, { once: true })
    })

  return async ({ run, signal }) => {
    signal.throwIfAborted()

    if (running < maxConcurrent) {
      running += 1
    } else {
      await waitForSlot({ signal })
    }

    try {
      return await run()
    } finally {
      release()
    }
  }
}
