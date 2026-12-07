import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { buildConfigWithDefaults } from '../buildConfigWithDefaults.js'

const dirname = path.dirname(fileURLToPath(import.meta.url))

export default buildConfigWithDefaults({
  config: {
    collections: [
      { slug: 'plain', fields: [], upload: true },
      {
        slug: 'shared-media',
        fields: [],
        upload: { localized: false, staticDir: path.join(dirname, 'shared-media') },
        versions: true,
      },
    ],
    localization: false,
    typescript: { autoGenerate: false },
  },
  suite: 'upload-localization-shared',
})
