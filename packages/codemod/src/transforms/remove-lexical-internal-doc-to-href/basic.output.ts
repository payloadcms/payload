import { LinkFeature, lexicalEditor } from '@payloadcms/richtext-lexical'
import { LinkJSXConverter } from '@payloadcms/richtext-lexical/react'

export const editor = lexicalEditor({
  features: ({ defaultFeatures }) => [
    ...defaultFeatures,
    LinkFeature({
      enabledCollections: ['pages'],
      // TODO: internalDocToHref was removed. Internal links now use generateFrontendURL of the linked collection: https://payloadcms.com/docs/configuration/collections#frontend-url
    }),
  ],
})

export const converters = ({ defaultConverters }) => ({
  ...defaultConverters,
  ...LinkJSXConverter({
    // TODO: internalDocToHref was removed. Internal links now use generateFrontendURL of the linked collection: https://payloadcms.com/docs/configuration/collections#frontend-url
  }),
})
