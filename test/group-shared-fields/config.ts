import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { buildConfigWithDefaults } from '../buildConfigWithDefaults.js'
import { peopleSlug, sharedAddressFields } from './shared.js'

const filename = fileURLToPath(import.meta.url)
const dirname = path.dirname(filename)

export default buildConfigWithDefaults({
  config: {
    admin: {
      importMap: {
        baseDir: path.resolve(dirname),
      },
    },
    collections: [
      {
        slug: peopleSlug,
        fields: [
          {
            name: 'address',
            type: 'group',
            fields: sharedAddressFields,
          },
          {
            name: 'addressesAdditional',
            type: 'array',
            fields: sharedAddressFields,
          },
        ],
      },
    ],
    typescript: {
      outputFile: path.resolve(dirname, 'payload-types.ts'),
    },
  },
  suite: 'group-shared-fields',
})
