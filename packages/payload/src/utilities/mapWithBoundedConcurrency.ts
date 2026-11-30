/** How many items run at once when no `concurrency` is given. */
export const DEFAULT_CONCURRENCY = 4

/**
 * Runs `mapper` for every item, with at most `concurrency` items running at once. The results
 * are in the order of `items`, whatever order the items finish in. After an item fails, no new
 * item starts. The returned promise rejects with the first error after the items that were
 * running finish, so no work continues after it settles.
 */
export async function mapWithBoundedConcurrency<TItem, TResult>({
  concurrency = DEFAULT_CONCURRENCY,
  items,
  mapper,
}: {
  concurrency?: number
  items: readonly TItem[]
  mapper: (args: { index: number; item: TItem }) => Promise<TResult>
}): Promise<TResult[]> {
  const results: TResult[] = new Array(items.length)
  let nextIndex = 0
  let failure: { error: unknown } | undefined

  const runWorker = async (): Promise<void> => {
    while (!failure && nextIndex < items.length) {
      const index = nextIndex
      nextIndex += 1

      try {
        results[index] = await mapper({ index, item: items[index]! })
      } catch (error) {
        // Only the first error is kept. The other workers stop before their next item.
        failure ??= { error }
      }
    }
  }

  const workerCount = Math.min(Math.max(1, concurrency), items.length)
  await Promise.all(Array.from({ length: workerCount }, runWorker))

  if (failure) {
    throw failure.error
  }

  return results
}
