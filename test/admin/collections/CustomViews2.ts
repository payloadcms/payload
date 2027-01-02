import type { CollectionConfig } from 'payload'

import {
  customCollectionMetaTitle,
  customCollectionParamViewPath,
  customCollectionParamViewPathBase,
  customDefaultTabMetaTitle,
  customEditLabel,
  customNestedTabViewPath,
  customTabComponent,
  customTabLabel,
  customTabViewPath,
  customVersionsTabMetaTitle,
  customViewMetaTitle,
  overriddenDefaultRouteTabLabel,
} from '../shared.js'
import { customViews2CollectionSlug } from '../slugs.js'

export const CustomViews2: CollectionConfig = {
  slug: customViews2CollectionSlug,
  admin: {
    meta: {
      alternates: {
        canonical: './',
        languages: { es: '/es/custom-views' },
      },
      applicationName: 'Custom Views App',
      icons: { apple: '/custom-apple-touch-icon.png', icon: '/custom-views-favicon.png' },
      manifest: '/custom-views.webmanifest',
      openGraph: {
        images: [
          { height: '630', url: '/custom-views-og.png', width: '1200' },
          { url: '/custom-views-og-secondary.png' },
        ],
        locale: 'en_US',
        type: 'website',
        url: './',
      },
      other: { 'custom-views-meta': 'custom other meta' },
      robots: { follow: true, googleBot: { follow: false, index: false }, index: false },
      title: customCollectionMetaTitle,
      twitter: {
        card: 'summary',
        creator: '@payloadcms',
        images: [{ alt: 'Custom views preview', url: '/custom-views-x.png' }],
        site: '@payloadcms_site',
        title: { absolute: 'Custom Views on X' },
      },
    },
    components: {
      views: {
        edit: {
          api: {
            tab: {
              Component: {
                path: '/components/CustomTabComponent/index.js#CustomTabComponent',
                clientProps: {
                  label: overriddenDefaultRouteTabLabel,
                },
              },
            },
          },
          customViewWithParam: {
            Component: '/components/views/CustomTabWithParam/index.js#CustomTabWithParamView',
            tab: {
              href: `${customCollectionParamViewPathBase}/123`,
              label: 'Custom Param View',
            },
            path: customCollectionParamViewPath,
          },
          default: {
            tab: {
              label: customEditLabel,
            },
            meta: {
              title: customDefaultTabMetaTitle,
            },
          },
          myCustomView: {
            Component: '/components/views/CustomTabLabel/index.js#CustomTabLabelView',
            tab: {
              href: '/custom-tab-view',
              label: customTabLabel,
            },
            path: '/custom-tab-view',
            meta: {
              title: customViewMetaTitle,
            },
          },
          myCustomViewWithCustomTab: {
            Component: '/components/views/CustomTabComponent/index.js#CustomTabComponentView',
            tab: {
              Component: {
                path: '/components/CustomTabComponent/index.js#CustomTabComponent',
                clientProps: {
                  label: customTabComponent,
                },
              },
            },
            path: customTabViewPath,
          },
          myCustomViewWithNestedPath: {
            Component: '/components/views/CustomTabNested/index.js#CustomNestedTabView',
            tab: {
              href: customNestedTabViewPath,
              label: 'Custom Nested Tab View',
            },
            path: customNestedTabViewPath,
            meta: {
              title: 'Custom Nested Meta Title',
            },
          },
          versions: {
            Component: '/components/views/CustomVersions/index.js#CustomVersionsView',
            meta: {
              title: customVersionsTabMetaTitle,
            },
          },
        },
      },
    },
  },
  fields: [
    {
      name: 'title',
      type: 'text',
    },
  ],
}
