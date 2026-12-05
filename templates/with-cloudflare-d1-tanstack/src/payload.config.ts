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
  // `process.env` covers CLI runs without `.dev.vars`, like `pnpm deploy:database` in CI
  secret: env.PAYLOAD_SECRET || process.env.PAYLOAD_SECRET || '',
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
