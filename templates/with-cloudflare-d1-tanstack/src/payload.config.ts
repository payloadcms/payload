import { sqliteD1Adapter } from '@payloadcms/db-d1-sqlite'
import { lexicalEditor } from '@payloadcms/richtext-lexical'
import { r2Storage } from '@payloadcms/storage-r2'
import { env } from 'cloudflare:workers'
import path from 'path'
import { buildConfig } from 'payload'
import { fileURLToPath } from 'url'

import { Media } from './collections/Media'
import { Users } from './collections/Users'

const filename = fileURLToPath(import.meta.url)
const dirname = path.dirname(filename)

export default buildConfig({
  admin: {
    user: Users.slug,
    importMap: {
      baseDir: path.resolve(dirname),
    },
  },
  // Workers cap PBKDF2 at 100,000 iterations
  auth: {
    passwordHashIterations: 100000,
  },
  collections: [Users, Media],
  editor: lexicalEditor(),
  // In the CLI, `env` comes from `.dev.vars`. A `PAYLOAD_SECRET` set in the shell wins, so
  // `pnpm deploy:database` can run with the deployed Worker's secret.
  secret: process.env.PAYLOAD_SECRET || env.PAYLOAD_SECRET || '',
  typescript: {
    outputFile: path.resolve(dirname, 'payload-types.ts'),
  },
  db: sqliteD1Adapter({ binding: env.D1 }),
  storage: [
    r2Storage({
      bucket: env.R2,
      collections: { media: true },
    }),
  ],
})
