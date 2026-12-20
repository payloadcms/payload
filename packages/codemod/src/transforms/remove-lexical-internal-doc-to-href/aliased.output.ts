import { LinkHTMLConverter as LinkConverter } from '@payloadcms/richtext-lexical/html'
import { LinkHTMLConverterAsync } from '@payloadcms/richtext-lexical/html-async'

const internalDocToHref = ({ linkNode }) => `/${linkNode.fields.doc?.value.slug}`

export const syncConverters = {
  ...LinkConverter({
    // TODO: internalDocToHref was removed. Internal links now use generateFrontendURL of the linked collection: https://payloadcms.com/docs/configuration/collections#frontend-url
  }),
}

export const asyncConverters = {
  ...LinkHTMLConverterAsync({
    // TODO: internalDocToHref was removed. Internal links now use generateFrontendURL of the linked collection: https://payloadcms.com/docs/configuration/collections#frontend-url
  }),
}
