import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { buildConfigWithDefaults } from '../buildConfigWithDefaults.js'
import { uuidDocsSlug } from './shared.js'

const filename = fileURLToPath(import.meta.url)
const dirname = path.dirname(filename)

export default buildConfigWithDefaults({
  suite: 'mongodb-custom-uuid-id',
  config: {
    admin: {
      importMap: {
        baseDir: path.resolve(dirname),
      },
    },
    collections: [
      {
        slug: uuidDocsSlug,
        fields: [
          {
            name: 'id',
            type: 'uuid',
            admin: {
              hidden: true,
            },
          },
          {
            name: 'title',
            type: 'text',
            required: true,
          },
        ],
      },
    ],
    typescript: {
      outputFile: path.resolve(dirname, 'payload-types.ts'),
    },
  },
})
