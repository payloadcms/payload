import { seoPlugin } from '@payloadcms/plugin-seo'

const nestedDocsPlugin = (options: { generateURL: () => string }) => options

export const seo = seoPlugin({
  collections: ['pages'],
  generateURL: ({ doc }) => `/${doc.slug}`,
})
export const unrelated = nestedDocsPlugin({ generateURL: () => '/' })
