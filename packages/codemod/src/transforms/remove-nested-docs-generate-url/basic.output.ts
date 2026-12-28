import { nestedDocsPlugin } from '@payloadcms/plugin-nested-docs'
import { buildConfig } from 'payload'

export default buildConfig({
  plugins: [
    nestedDocsPlugin({
      collections: ['pages'],
      generateLabel: (_, doc) => String(doc.title),
      // TODO: nestedDocsPlugin no longer accepts generateURL. Breadcrumb URLs now come from generateFrontendURL on the collection: https://payloadcms.com/docs/plugins/nested-docs
    }),
  ],
})
