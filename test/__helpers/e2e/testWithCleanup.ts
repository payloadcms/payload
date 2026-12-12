import { test as base } from '@playwright/test'

export type OnTestFinished = (cleanup: () => Promise<unknown> | void) => void

export const test = base.extend<{ onTestFinished: OnTestFinished }>({
  onTestFinished: async ({ context }, use) => {
    // Keep the browser context available to cleanup callbacks that use page.request.
    void context
    const cleanups: (() => Promise<unknown> | void)[] = []
    await use((cleanup) => cleanups.push(cleanup))

    const errors: unknown[] = []
    for (const cleanup of cleanups.reverse()) {
      try {
        await cleanup()
      } catch (error) {
        errors.push(error)
      }
    }
    if (errors.length) {
      throw new AggregateError(errors, 'Could not clean up all test resources')
    }
  },
})
