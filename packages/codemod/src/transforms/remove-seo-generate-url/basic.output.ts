import { seoPlugin } from '@payloadcms/plugin-seo'
import { buildConfig } from 'payload'

export default buildConfig({
  plugins: [
    seoPlugin({
      collections: ['pages'],
      generateTitle: ({ doc }) => doc.title,
      // TODO: seoPlugin no longer accepts generateURL. Add generateFrontendURL to your collections and globals instead: https://payloadcms.com/docs/configuration/collections#frontend-url
    }),
  ],
})
