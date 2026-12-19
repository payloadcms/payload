import { LinkFeature, lexicalEditor } from '@payloadcms/richtext-lexical'
import { LinkJSXConverter } from '@payloadcms/richtext-lexical/react'

export const editor = lexicalEditor({
  features: ({ defaultFeatures }) => [
    ...defaultFeatures,
    LinkFeature({
      enabledCollections: ['pages'],
      internalDocToHref: ({ linkNode }) => `/${linkNode.fields.doc?.value.slug}`,
    }),
  ],
})

export const converters = ({ defaultConverters }) => ({
  ...defaultConverters,
  ...LinkJSXConverter({ internalDocToHref: ({ linkNode }) => `/${linkNode.fields.doc?.value.slug}` }),
})
