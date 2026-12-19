import type { CollectionConfig } from 'payload'

export const Media: CollectionConfig = {
  slug: 'media',
  admin: {
    livePreview: {
      url: ({ data, req }) => `/${req.locale}/${data.slug}`,
    },
  },
  upload: {
    adminThumbnail: ({ doc }) => String(doc.url),
  },
  fields: [
    {
      name: 'link',
      type: 'text',
      admin: {
        components: {
          preview: ({ locale }: { locale: string }) => locale,
        },
      },
    },
  ],
}
