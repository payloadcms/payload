import { cloudflare } from '@cloudflare/vite-plugin'
import { withPayload } from '@payloadcms/tanstack-start'
import { tanstackStart } from '@tanstack/react-start/plugin/vite'
import viteReact from '@vitejs/plugin-react'
import rsc from '@vitejs/plugin-rsc'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

export default defineConfig(
  withPayload(
    ({ pluginOptions }) => ({
      plugins: [
        cloudflare({
          // Keep `vite dev` on local D1 and R2, even for bindings marked `remote` in wrangler.jsonc
          remoteBindings: false,
          // Runs the server, and its RSC environment, inside workerd in dev and in the build
          viteEnvironment: { name: 'ssr', childEnvironments: ['rsc'] },
        }),
        rsc(pluginOptions.rsc),
        tanstackStart(pluginOptions.tanstackStart),
        viteReact(pluginOptions.react),
      ],
      build: {
        // Vite doesn't minify server builds by default. Minifying the Worker halves its
        // size, which shortens upload and startup.
        minify: true,
      },
      resolve: {
        alias: {
          '@/': `${path.resolve(__dirname, 'src')}/`,
        },
      },
      server: {
        port: 3000,
      },
    }),
    { payloadConfigPath: path.resolve(__dirname, 'src', 'payload.config.ts') },
  ),
)
