import { withPayload } from '@payloadcms/next/withPayload'
import path from 'node:path'

const root = path.resolve(import.meta.dirname, '../../..')
const config = {
  output: 'standalone',
  outputFileTracingRoot: root,
  // Match withPayload's externalization so both builds exercise Node's file-type entry.
  serverExternalPackages: ['file-type'],
  turbopack: { root },
}

export default process.env.USE_WITH_PAYLOAD === 'true' ? withPayload(config) : config
