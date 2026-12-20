import { PreviewField as SEOPreview } from '@payloadcms/plugin-seo/fields'

export const fields = [
  SEOPreview({
    hasGenerateFn: true,
    titlePath: 'meta.title',
    descriptionPath: 'meta.description',
  }),
  SEOPreview({ hasGenerateFn: false }),
]
