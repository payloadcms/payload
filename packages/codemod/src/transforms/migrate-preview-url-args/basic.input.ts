import type { CollectionConfig } from 'payload'

export const Pages: CollectionConfig = {
  slug: 'pages',
  admin: {
    livePreview: {
      url: ({ data, locale, payload }) => {
        payload.logger.info('Building the live preview URL')

        return `/${locale.code}/${data.slug}`
      },
    },
    preview: (doc, { locale, token }) => `/${locale}/${doc.slug}?token=${token}`,
  },
  fields: [],
}

export const Posts: CollectionConfig = {
  slug: 'posts',
  admin: {
    livePreview: {
      url: ({ data, locale: currentLocale, req: request }) =>
        `/${currentLocale.code}/posts/${data.slug}?host=${request.host}`,
    },
    preview: (doc, { locale }) => generatePreviewPath({ locale, slug: doc.slug }),
  },
  fields: [],
}

export const Products: CollectionConfig = {
  slug: 'products',
  admin: {
    livePreview: {
      url: (args) => `/${args.locale.code}/products/${args.data.slug}`,
    },
    preview(doc, options) {
      return `/${options.locale}/products/${doc.slug}`
    },
  },
  fields: [],
}

declare function generatePreviewPath(args: { locale: string; slug: unknown }): string
