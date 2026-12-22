import { nestedDocsPlugin } from '@payloadcms/plugin-nested-docs'

const seoPlugin = (options: { generateURL: () => string }) => options

export const nestedDocs = nestedDocsPlugin({
  collections: ['pages'],
  generateURL: (docs) => docs.reduce((url, doc) => `${url}/${doc.slug}`, ''),
})
export const unrelated = seoPlugin({ generateURL: () => '/' })
