/**
 * Maps `cloudflare:workers` to `cloudflareWorkers.ts` for Node processes that
 * load the Payload config outside Vite, like the Playwright test runner. Loaded
 * with `node --import`.
 */
import { registerHooks } from 'node:module'

const shimURL = new URL('./cloudflareWorkers.ts', import.meta.url).href

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'cloudflare:workers') {
      return { shortCircuit: true, url: shimURL }
    }

    return nextResolve(specifier, context)
  },
})
