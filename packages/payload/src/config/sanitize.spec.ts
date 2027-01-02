import type { RichTextAdapter } from '../admin/RichText.js'
import type { Block, RichTextField } from '../fields/config/types.js'
import type { Config } from './types.js'

import { describe, expect, it } from 'vitest'

import { InvalidConfiguration } from '../errors/InvalidConfiguration.js'
import { MissingEditorProp } from '../errors/MissingEditorProp.js'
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

  it('should keep top-level blocks when an already sanitized config is sanitized again', () => {
    const block: NonNullable<Config['blocks']>[number] = {
      slug: 'hero',
      fields: [{ name: 'title', type: 'text' }],
    }

    const firstPass = sanitizeConfig({ ...configDefaults, blocks: [block] })
    const fieldsAfterFirstPass = firstPass.blocks[0]!.fields.length

    const secondPass = sanitizeConfig({ ...configDefaults, blocks: [block] })

    expect(secondPass.blocks.map(({ slug }) => slug)).toEqual(['hero'])
    expect(secondPass.blocks[0]!.fields).toHaveLength(fieldsAfterFirstPass)
  })

  it('refreshes only inherited editors when reusing a block', () => {
    const first = {} as RichTextAdapter
    const second = {} as RichTextAdapter
    const inherited: RichTextField = { name: 'body', type: 'richText' }
    const explicit: RichTextField = { name: 'caption', type: 'richText', editor: () => first }
    const block: Block = {
      slug: 'hero',
      fields: [{ name: 'content', type: 'group', fields: [inherited, explicit] }],
    }

    sanitizeConfig({ ...configDefaults, blocks: [block], editor: () => first })
    expect(inherited.editor).toBe(first)
    expect(explicit.editor).toBe(first)

    sanitizeConfig({ ...configDefaults, blocks: [block], editor: () => second })
    expect(inherited.editor).toBe(second)
    expect(explicit.editor).toBe(first)
  })

  it('reports a missing editor if a reused block loses its root editor', () => {
    const block: Block = { slug: 'hero', fields: [{ name: 'body', type: 'richText' }] }
    sanitizeConfig({ ...configDefaults, blocks: [block], editor: () => ({}) as RichTextAdapter })

    expect(() => sanitizeConfig({ ...configDefaults, blocks: [block] })).toThrow(MissingEditorProp)
  })
})
