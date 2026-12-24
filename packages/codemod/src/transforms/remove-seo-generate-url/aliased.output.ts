import { seoPlugin as payloadSEO } from '@payloadcms/plugin-seo'
import type { GenerateURL } from '@payloadcms/plugin-seo/types'

const generateURL: GenerateURL = ({ doc }) => `/${doc.slug}`

export const seo = payloadSEO({
  // TODO: seoPlugin no longer accepts generateURL. Add generateFrontendURL to your collections and globals instead: https://payloadcms.com/docs/configuration/collections#frontend-url
  globals: ['header'],
})
