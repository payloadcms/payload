import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import tsconfigPaths from 'vite-tsconfig-paths'

const dirname = path.dirname(fileURLToPath(import.meta.url))

export default defineConfig({
  plugins: [tsconfigPaths(), react()],
  resolve: {
    alias: {
      // Tests run in Node, so bindings come from wrangler's local platform proxy
      'cloudflare:workers': path.resolve(dirname, 'tests/helpers/cloudflareWorkers.ts'),
    },
  },
  test: {
    // The API tests run Payload, which needs Node APIs that jsdom breaks (wrangler's esbuild)
    environment: 'node',
    setupFiles: ['./vitest.setup.ts'],
    include: ['tests/int/**/*.int.spec.ts'],
  },
})
