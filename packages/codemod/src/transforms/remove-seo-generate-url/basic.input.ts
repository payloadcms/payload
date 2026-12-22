import { seoPlugin } from '@payloadcms/plugin-seo'
import { buildConfig } from 'payload'

export default buildConfig({
  plugins: [
    seoPlugin({
      collections: ['pages'],
      generateTitle: ({ doc }) => doc.title,
      generateURL: ({ doc }) => `https://example.com/${doc.slug}`,
    }),
  ],
})
