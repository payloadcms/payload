import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { buildConfigWithDefaults } from '../buildConfigWithDefaults.js'
import {
  nestedUUIDDocsSlug,
  numberIDDocsSlug,
  textIDDocsSlug,
  uuidDocsSlug,
  uuidRefsSlug,
} from './shared.js'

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
        versions: true,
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
          {
            name: 'externalID',
            type: 'uuid',
          },
          {
            name: 'localizedExternalID',
            type: 'uuid',
            localized: true,
          },
          {
            name: 'children',
            type: 'join',
            collection: nestedUUIDDocsSlug,
            on: 'parentDoc',
          },
        ],
      },
      {
        slug: nestedUUIDDocsSlug,
        fields: [
          {
            type: 'row',
            fields: [
              {
                name: 'id',
                type: 'uuid',
              },
              {
                name: 'title',
                type: 'text',
              },
            ],
          },
          {
            name: 'parentDoc',
            type: 'relationship',
            relationTo: uuidDocsSlug,
          },
        ],
      },
      {
        slug: numberIDDocsSlug,
        fields: [
          {
            name: 'id',
            type: 'number',
          },
        ],
      },
      {
        slug: textIDDocsSlug,
        fields: [
          {
            name: 'id',
            type: 'text',
          },
          {
            name: 'version',
            type: 'group',
            fields: [
              {
                name: 'label',
                type: 'text',
              },
            ],
          },
        ],
        versions: false,
      },
      {
        slug: uuidRefsSlug,
        fields: [
          {
            name: 'title',
            type: 'text',
            required: true,
          },
          {
            name: 'ref',
            type: 'relationship',
            relationTo: uuidDocsSlug,
          },
          {
            name: 'nestedRef',
            type: 'relationship',
            relationTo: nestedUUIDDocsSlug,
          },
          {
            name: 'polyRef',
            type: 'relationship',
            hasMany: true,
            relationTo: [uuidDocsSlug, textIDDocsSlug],
          },
        ],
      },
    ],
    localization: {
      defaultLocale: 'en',
      locales: ['en', 'es'],
    },
    typescript: {
      outputFile: path.resolve(dirname, 'payload-types.ts'),
    },
  },
})
