import type { CollectionConfig, Field, GlobalConfig } from 'payload'

import { headerGlobalSlug, postsSlug } from '../shared.js'

const sharedEditor: Field = {
  name: 'content',
  type: 'richText',
  editor: () => ({
    CellComponent: '@payloadcms/richtext-lexical/rsc#RscEntryLexicalCell',
    FieldComponent: '@payloadcms/richtext-lexical/rsc#RscEntryLexicalField',
    *getStoredSubFields({ req, value }) {
      if (value?.translations && req.locale === 'fr') {
        yield {
          data: { text: value.translations },
          fields: [{ name: 'text', type: 'text', localized: true }],
        }
      } else if (value) {
        yield { data: value, fields: [{ name: 'text', type: 'text' }] }
      }
    },
    validate: () => true,
  }),
}

export const SharedEditorPosts: CollectionConfig = {
  slug: postsSlug,
  fields: [{ name: 'title', type: 'text' }, sharedEditor],
}

export const SharedEditorHeader: GlobalConfig = {
  slug: headerGlobalSlug,
  fields: [{ name: 'navLabel', type: 'text' }, { ...sharedEditor }],
}
