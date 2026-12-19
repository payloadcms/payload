import type { Config } from 'payload'

import { multiTenantPlugin } from '@payloadcms/plugin-multi-tenant'
import { getTenantFromCookie } from '@payloadcms/plugin-multi-tenant/utilities'
import { fileURLToPath } from 'node:url'
import path from 'path'
const filename = fileURLToPath(import.meta.url)
const dirname = path.dirname(filename)

import type { Config as ConfigType } from './payload-types.js'

import { AutosaveGlobal } from './collections/AutosaveGlobal.js'
import { Media } from './collections/Media.js'
import { Menu } from './collections/Menu.js'
import { MenuItems } from './collections/MenuItems.js'
import { MultiTenantPosts } from './collections/MultiTenantPosts.js'
import { Relationships } from './collections/Relationships.js'
import { Tenants } from './collections/Tenants.js'
import { Users } from './collections/Users/index.js'
import { seed } from './seed/index.js'
import {
  autosaveGlobalSlug,
  foldersSlug,
  mediaSlug,
  menuItemsSlug,
  menuSlug,
  multiTenantPostsSlug,
  notTenantedSlug,
} from './shared.js'

export const baseConfig: Partial<Config> = {
  branching: true,
  globals: [{ slug: 'site-header', fields: [{ name: 'title', type: 'text' }] }],
  collections: [
    Tenants,
    Users,
    MenuItems,
    Menu,
    AutosaveGlobal,
    Relationships,
    MultiTenantPosts,
    Media,
    {
      slug: notTenantedSlug,
      admin: {
        useAsTitle: 'name',
      },
      fields: [
        {
          name: 'name',
          type: 'text',
        },
      ],
      versions: false,
    },
    {
      slug: foldersSlug,
      hierarchy: {
        parentFieldName: 'folder',
      },
      admin: {
        useAsTitle: 'name',
      },
      fields: [
        {
          name: 'name',
          type: 'text',
          required: true,
        },
      ],
      versions: false,
    },
  ],
  admin: {
    autoLogin: false,
    importMap: {
      baseDir: path.resolve(dirname),
    },
    components: {
      beforeLogin: ['/components/BeforeLogin/index.js#BeforeLogin'],
      graphics: {
        Logo: '/components/Logo/index.js#Logo',
      },
    },
  },
  endpoints: [
    {
      path: '/unassign-tenant/:id',
      method: 'post',
      handler: async (req) => {
        // Bypass tenant validation to simulate content created before the multi-tenant plugin was installed.
        await req.payload.db.updateOne({
          collection: menuItemsSlug,
          id: String(req.routeParams?.id),
          data: { tenant: null },
          returning: false,
        })

        return Response.json({ success: true })
      },
    },
  ],
  plugins: [
    multiTenantPlugin<ConfigType>({
      userHasAccessToAllTenants: (user) => Boolean(user.roles?.includes('admin')),
      useTenantsCollectionAccess: false,
      tenantField: {
        access: {},
      },
      tenantsArrayField: {
        rowFields: [
          {
            name: 'tenantRole',
            type: 'select',
            defaultValue: 'admin',
            options: [
              {
                label: 'Admin',
                value: 'admin',
              },
              {
                label: 'Member',
                value: 'member',
              },
            ],
            saveToJWT: true,
          },
        ],
      },
      collections: {
        [foldersSlug]: {},
        [menuItemsSlug]: {
          useTenantAccess: false,
        },
        [menuSlug]: {
          isGlobal: true,
        },
        [autosaveGlobalSlug]: {
          isGlobal: true,
        },
        ['relationships']: {},
        [multiTenantPostsSlug]: {
          accessResultOverride: ({ accessKey, accessResult }) => {
            multiTenantPostsAccessResultEvents.push({ accessKey, accessResult })
            return accessResult
          },
          tenantFieldOverrides: {
            hasMany: true,
          },
        },
        [mediaSlug]: {},
      },
      i18n: {
        translations: {
          en: {
            'field-assignedTenant-label': 'Site',
            'nav-tenantSelector-label': 'Filter by Site',
            'assign-tenant-button-label': 'Assign Site',
          },
        },
      },
    }),
  ],
  localization: {
    defaultLocale: 'en',
    locales: ['en', 'es', 'fr'],
    filterAvailableLocales: async ({ locales, req }) => {
      const tenant = getTenantFromCookie(req.headers, 'text')
      if (tenant) {
        const fullTenant = await req.payload.findByID({
          collection: 'tenants',
          id: tenant,
          overrideAccess: true,
        })
        if (
          fullTenant &&
          Array.isArray(fullTenant.selectedLocales) &&
          fullTenant.selectedLocales.length > 0
        ) {
          if (fullTenant.selectedLocales.includes('allLocales')) {
            return locales
          }
          return locales.filter((locale) =>
            fullTenant.selectedLocales?.includes(locale.code as any),
          )
        }
      }
      return locales
    },
  },
  typescript: {
    outputFile: path.resolve(dirname, 'payload-types.ts'),
  },
}

export const multiTenantPostsAccessResultEvents: Array<{
  accessKey: string
  accessResult: unknown
}> = []

export { seed }
