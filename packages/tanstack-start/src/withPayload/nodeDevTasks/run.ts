/**
 * Runs Payload's Node-only dev tasks for an app whose server runs in workerd:
 * pushes the database schema and generates types. `payloadNodeDevTasks` runs it
 * with `payload run <this file> <configPath>`, so the config can import
 * `cloudflare:workers` and gets the same local bindings as the dev server.
 */
import type { SanitizedConfig } from 'payload'

import { pathToFileURL } from 'node:url'
import { getPayload } from 'payload'
import { generateTypes } from 'payload/node'

const config: SanitizedConfig = await (await import(pathToFileURL(process.argv[2]!).href)).default

// `init` would spawn the CLI for types and return before they're written, so generate them here
const autoGenerateTypes = config.typescript.autoGenerate !== false
config.typescript.autoGenerate = false
// The app already reports telemetry
config.telemetry = false

// Connecting pushes the schema. `onInit` already runs in the app.
const [payload] = await Promise.all([
  getPayload({ config, disableOnInit: true }),
  autoGenerateTypes && generateTypes(config, { log: false }),
])

await payload.destroy()
