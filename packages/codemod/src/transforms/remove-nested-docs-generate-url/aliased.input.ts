import { nestedDocsPlugin as nestedDocs } from '@payloadcms/plugin-nested-docs'
import type { GenerateURL } from '@payloadcms/plugin-nested-docs/types'

const generateURL: GenerateURL = (docs) => docs.map((doc) => String(doc.slug)).join('/')

export const plugin = nestedDocs({
  generateURL,
  collections: ['categories'],
})
