import type { CollectionConfig, GroupField } from 'payload'

import {
  BlocksFeature,
  lexicalEditor,
  LinkFeature,
  UploadFeature,
} from '@payloadcms/richtext-lexical'

import {
  getInputSchemaFields,
  inputSchemaCollectionSlug,
  validationUploadsSlug,
} from '../shared.js'

const metaGroup = (): GroupField => ({
  name: 'meta',
  type: 'group',
  interfaceName: 'InputMeta',
  fields: [
    {
      name: 'details',
      type: 'json',
      jsonSchema: {
        fileMatch: ['a://details.json'],
        schema: { type: 'object' },
        uri: 'a://details.json',
      },
    },
  ],
})

export const inputSchemaCollection: CollectionConfig = {
  slug: inputSchemaCollectionSlug,
  fields: [
    ...getInputSchemaFields(),
    metaGroup(),
    {
      name: 'body',
      type: 'richText',
      editor: lexicalEditor({
        features: [
          BlocksFeature({ blocks: [{ slug: 'card', fields: [metaGroup()] }] }),
          LinkFeature({ fields: ({ defaultFields }) => [...defaultFields, metaGroup()] }),
          UploadFeature({ collections: { [validationUploadsSlug]: { fields: [metaGroup()] } } }),
        ],
      }),
    },
  ],
}
