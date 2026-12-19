import type { CollectionConfig, Field, GlobalConfig, PayloadRequest } from 'payload'

import { headerGlobalSlug, localizedSlug, pagesSlug, postsSlug } from '../shared.js'

const sharedEditor: Field = {
  name: 'content',
  type: 'richText',
  editor: () => ({
    CellComponent: '@payloadcms/richtext-lexical/rsc#RscEntryLexicalCell',
    FieldComponent: '@payloadcms/richtext-lexical/rsc#RscEntryLexicalField',
    *getStoredSubFields({ req, value }) {
      if (req.locale && value?.translations?.[req.locale] !== undefined) {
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
  hooks: { afterChange: [recordWriteLocale] },
}

export const LocalizedEditorPosts: CollectionConfig = {
  ...SharedEditorPosts,
  slug: localizedSlug,
  fields: [{ name: 'title', type: 'text', localized: true }, { ...sharedEditor }],
}

export const LocalizedEditorPages: CollectionConfig = {
  ...LocalizedEditorPosts,
  slug: pagesSlug,
  fields: [{ ...sharedEditor }, { name: 'title', type: 'text', localized: true }],
  versions: { drafts: true },
}

export const SharedEditorHeader: GlobalConfig = {
  slug: headerGlobalSlug,
  fields: [{ name: 'navLabel', type: 'text' }, { ...sharedEditor }],
  hooks: { afterChange: [recordWriteLocale] },
}

function recordWriteLocale({ req }: { req: PayloadRequest }) {
  if (Array.isArray(req.context.writtenLocales)) {
    req.context.writtenLocales.push(req.locale)
  }
}
