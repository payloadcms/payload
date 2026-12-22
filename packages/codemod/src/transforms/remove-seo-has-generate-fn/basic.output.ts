import { PreviewField as SEOPreview } from '@payloadcms/plugin-seo/fields'

export const fields = [
  SEOPreview({
    titlePath: 'meta.title',
    descriptionPath: 'meta.description',
  }),
  SEOPreview({}),
]
