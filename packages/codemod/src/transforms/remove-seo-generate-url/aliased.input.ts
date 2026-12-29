import { seoPlugin as payloadSEO } from '@payloadcms/plugin-seo'
import type { GenerateURL } from '@payloadcms/plugin-seo/types'

const generateURL: GenerateURL = ({ doc }) => `/${doc.slug}`

export const seo = payloadSEO({
  generateURL,
  globals: ['header'],
})
