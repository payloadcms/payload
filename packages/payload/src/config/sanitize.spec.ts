import type { Config } from './types.js'

import { describe, expect, it } from 'vitest'

import { InvalidConfiguration } from '../errors/InvalidConfiguration.js'
import { getHierarchyFieldName, HIERARCHY_CONTENTS_FIELD } from '../hierarchy/constants.js'
import { resolveHierarchyCollections } from '../hierarchy/resolveHierarchyCollections.js'
import { sanitizeConfig } from './sanitize.js'

const configDefaults: Config = {
  db: {
    defaultIDType: 'text',
    // @ts-expect-error partial config
    init: () => {},
  },
  secret: 'secret',
}

describe('sanitizeConfig', () => {
  it('should register automatic hierarchy contents only once when resolving again', () => {
    const config = sanitizeConfig({
      ...configDefaults,
      collections: [
        { slug: 'folders', fields: [], folders: true },
        {
          slug: 'pages',
          fields: [
            {
              name: getHierarchyFieldName('folders'),
              type: 'relationship',
              relationTo: 'folders',
            },
          ],
        },
      ],
    })

    resolveHierarchyCollections(config)

    const folders = config.collections.find(({ slug }) => slug === 'folders')!

    expect(
      folders.fields.filter(
        (field) => field.type === 'join' && field.name === HIERARCHY_CONTENTS_FIELD,
      ),
    ).toHaveLength(1)
    expect(
      folders.polymorphicJoins.filter(({ field }) => field.name === HIERARCHY_CONTENTS_FIELD),
    ).toHaveLength(1)
  })

  it.each([
    { cookiePrefix: undefined, expected: 'payload' },
    { cookiePrefix: '', expected: 'payload' },
    { cookiePrefix: 'payload', expected: 'payload' },
    { cookiePrefix: 'my-app', expected: 'my-app' },
    { cookiePrefix: 'My_app.123', expected: 'My_app.123' },
    { cookiePrefix: "!#$%&'*+-.^_`|~", expected: "!#$%&'*+-.^_`|~" },
  ])('should sanitize cookiePrefix $cookiePrefix to $expected', ({ cookiePrefix, expected }) => {
    const sanitizedConfig = sanitizeConfig({ ...configDefaults, cookiePrefix })

    expect(sanitizedConfig.cookiePrefix).toBe(expected)
  })

  it.each([
    ' ',
    '\t',
    '\n',
    ' my-app',
    'my-app ',
    'my app',
    'my-app\n',
    'my;app',
    'my=app',
    'my/app',
    'my\u0000app',
    'my\u007Fapp',
    'caf\u00E9',
  ])('should reject invalid cookiePrefix %j', (cookiePrefix) => {
    expect(() => sanitizeConfig({ ...configDefaults, cookiePrefix })).toThrow(InvalidConfiguration)
  })

  it('should populate sanitized root config defaults for a minimal config', () => {
    const config: Config = {
      ...configDefaults,
    }

    const sanitizedConfig = sanitizeConfig(config)

    expect(sanitizedConfig.cookiePrefix).toBe('payload')
    expect(sanitizedConfig.admin).toMatchObject({
      avatar: 'gravatar',
      components: {},
      custom: {},
      dashboard: {
        defaultLayout: [
          { widgetSlug: 'welcome', width: 'full' },
          { widgetSlug: 'activity', width: 'full' },
          { widgetSlug: 'collections', width: 'full' },
        ],
        widgets: expect.any(Array),
      },
      dateFormat: 'MMMM do yyyy, h:mm a',
      dependencies: {},
      importMap: {
        baseDir: process.cwd(),
      },
      meta: {
        defaultOGImageType: 'dynamic',
        robots: 'noindex, nofollow',
        titleSuffix: '- Payload',
      },
      routes: {
        account: '/account',
        createFirstUser: '/create-first-user',
        forgot: '/forgot',
        inactivity: '/logout-inactivity',
        login: '/login',
        logout: '/logout',
        reset: '/reset',
        unauthorized: '/unauthorized',
      },
      theme: 'all',
      timezones: {
        supportedTimezones: expect.any(Array),
      },
      user: 'users',
    })
    expect(sanitizedConfig.graphQL).toEqual({
      disableIntrospectionInProduction: true,
      disablePlaygroundInProduction: true,
      maxComplexity: 1000,
      schemaOutputFile: `${process.cwd()}/schema.graphql`,
    })
    expect(sanitizedConfig.typescript).toEqual({
      autoGenerate: true,
      outputFile: `${process.cwd()}/payload-types.ts`,
    })
    expect(sanitizedConfig.routes).toEqual({
      admin: '/admin',
      api: '/api',
      graphQL: '/graphql',
      graphQLPlayground: '/graphql-playground',
    })
  })

  it('should not register a duplicate default widget when the config defines one with the same slug', () => {
    const sanitizedConfig = sanitizeConfig({
      ...configDefaults,
      admin: {
        dashboard: {
          widgets: [
            {
              Component: '/CustomCollectionsWidget#CustomCollectionsWidget',
              imageAltText: 'Collections overview',
              imageURL: '/images/collections.png',
              label: 'My Collections',
              minWidth: 'large',
              slug: 'collections',
            },
            {
              Component: '/CustomActivityWidget#CustomActivityWidget',
              slug: 'activity',
            },
          ],
        },
      },
    })

    const widgets = sanitizedConfig.admin.dashboard.widgets

    expect(widgets.filter(({ slug }) => slug === 'collections')).toHaveLength(1)
    expect(widgets.find(({ slug }) => slug === 'collections')).toMatchObject({
      Component: '/CustomCollectionsWidget#CustomCollectionsWidget',
      imageAltText: 'Collections overview',
      imageURL: '/images/collections.png',
      label: 'My Collections',
      minWidth: 'large',
    })
    expect(widgets.filter(({ slug }) => slug === 'activity')).toHaveLength(1)
    expect(widgets.find(({ slug }) => slug === 'activity')?.Component).toBe(
      '/CustomActivityWidget#CustomActivityWidget',
    )
    // built-in widgets without an override are still registered
    expect(widgets.filter(({ slug }) => slug === 'welcome')).toHaveLength(1)
    expect(widgets.filter(({ slug }) => slug === 'collection-query')).toHaveLength(1)
  })

  it('should not register a duplicate default upload-dropzone widget when the config defines one', () => {
    const sanitizedConfig = sanitizeConfig({
      ...configDefaults,
      admin: {
        dashboard: {
          widgets: [
            {
              Component: '/CustomUploadWidget#CustomUploadWidget',
              slug: 'upload-dropzone',
            },
          ],
        },
      },
      collections: [{ fields: [], slug: 'media', upload: {} }],
    })

    const widgets = sanitizedConfig.admin.dashboard.widgets

    expect(widgets.filter(({ slug }) => slug === 'upload-dropzone')).toHaveLength(1)
    expect(widgets.find(({ slug }) => slug === 'upload-dropzone')?.Component).toBe(
      '/CustomUploadWidget#CustomUploadWidget',
    )
  })

  it('should throw for unsupported password hash iterations', () => {
    expect(() =>
      sanitizeConfig({
        ...configDefaults,
        // @ts-expect-error unsupported value from an untyped config
        auth: { passwordHashIterations: 200000 },
      }),
    ).toThrow(InvalidConfiguration)
  })

  it('should accept sidebar tab order slugs for the built-in, custom, and hierarchy tabs', () => {
    expect(() =>
      sanitizeConfig({
        ...configDefaults,
        admin: {
          components: {
            sidebar: {
              tabs: {
                items: [{ slug: 'reports', components: { Content: '/Reports#Reports' } }],
                order: ['hierarchy-folders', 'reports', 'nav'],
              },
            },
          },
        },
        collections: [{ slug: 'folders', fields: [], folders: true }],
      }),
    ).not.toThrow()
  })

  it('should throw when sidebar tab order lists a slug that matches no tab', () => {
    expect(() =>
      sanitizeConfig({
        ...configDefaults,
        admin: {
          components: {
            sidebar: {
              tabs: {
                order: ['nav', 'reprots'],
              },
            },
          },
        },
      }),
    ).toThrow(InvalidConfiguration)
  })

  it('should throw when a custom sidebar tab uses the built-in nav slug', () => {
    expect(() =>
      sanitizeConfig({
        ...configDefaults,
        admin: {
          components: {
            sidebar: {
              tabs: {
                items: [{ slug: 'nav', components: { Content: '/Custom#Custom' } }],
              },
            },
          },
        },
      }),
    ).toThrow(InvalidConfiguration)
  })

  it('should populate a nested default when the property is explicitly undefined', () => {
    const config: Config = {
      ...configDefaults,
      admin: {
        avatar: undefined,
      },
    }

    const sanitizedConfig = sanitizeConfig(config)

    expect(sanitizedConfig.admin.avatar).toBe('gravatar')
  })

  it('should populate sanitized localization defaults with no locales', () => {
    const config: Config = {
      ...configDefaults,
      localization: {
        defaultLocale: 'en',
        locales: [],
      },
    }

    const sanitizedConfig = sanitizeConfig(config)

    expect(sanitizedConfig.localization).toEqual({
      defaultLocale: 'en',
      fallback: true,
      localeCodes: [],
      locales: [],
    })
  })
})
