import type { CollectionConfig } from 'payload'

export const Pages: CollectionConfig = {
  slug: 'pages',
  admin: {
    livePreview: {
      url: ({ data, req }) => {
        req.payload.logger.info('Building the live preview URL')

        return `/${req.locale}/${data.slug}`
      },
    },
    preview: (doc, { token, req }) => `/${req.locale}/${doc.slug}?token=${token}`,
  },
  fields: [],
}

export const Posts: CollectionConfig = {
  slug: 'posts',
  admin: {
    livePreview: {
      url: ({ data, req: request }) =>
        `/${request.locale}/posts/${data.slug}?host=${request.host}`,
    },
    preview: (doc, { req }) => generatePreviewPath({ locale: req.locale, slug: doc.slug }),
  },
  fields: [],
}

export const Products: CollectionConfig = {
  slug: 'products',
  admin: {
    livePreview: {
      url: (args) => `/${args.req.locale}/products/${args.data.slug}`,
    },
    preview(doc, options) {
      return `/${options.req.locale}/products/${doc.slug}`
    },
  },
  fields: [],
}

declare function generatePreviewPath(args: { locale: string; slug: unknown }): string
