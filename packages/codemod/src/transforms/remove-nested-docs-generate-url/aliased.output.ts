import { nestedDocsPlugin as nestedDocs } from '@payloadcms/plugin-nested-docs'
import type { GenerateURL } from '@payloadcms/plugin-nested-docs/types'

const generateURL: GenerateURL = (docs) => docs.map((doc) => String(doc.slug)).join('/')

export const plugin = nestedDocs({
  // TODO: nestedDocsPlugin no longer accepts generateURL. Breadcrumb URLs now come from generateFrontendURL on the collection: https://payloadcms.com/docs/plugins/nested-docs
  collections: ['categories'],
})
