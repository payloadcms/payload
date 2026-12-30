import type { JSONSchema4 } from 'json-schema'
import { compile } from 'json-schema-to-typescript'
import { describe, it, expect } from 'vitest'

import type { Config } from '../config/types.js'

import { sanitizeConfig } from '../config/sanitize.js'
import { configToJSONSchema } from './configToJSONSchema.js'
import type { Block, BlocksField, RichTextField } from '../fields/config/types.js'

describe('configToJSONSchema', () => {
  it('should generate never for empty supported timezones', async () => {
    const config = await sanitizeConfig({
      admin: {
        timezones: {
          defaultTimezone: 'Europe/London',
          supportedTimezones: [],
        },
      },
      collections: [],
    } as Config)
    const schema = configToJSONSchema(config, 'text')
    const types = await compile(schema, 'Config', { unreachableDefinitions: true })

    expect(types).toContain('export type SupportedTimezones = never;')
  })

  it('should handle optional arrays with required fields', async () => {
    // @ts-expect-error
    const config: Config = {
      collections: [
        {
          slug: 'test',
          fields: [
            {
              name: 'someRequiredField',
              type: 'array',
              fields: [
                {
                  name: 'someRequiredField',
                  type: 'text',
                  required: true,
                },
              ],
            },
          ],
          timestamps: false,
        },
      ],
    }

    const sanitizedConfig = await sanitizeConfig(config)
    const schema = configToJSONSchema(sanitizedConfig, 'text')

    expect(schema?.definitions?.test).toStrictEqual({
      type: 'object',
      additionalProperties: false,
      properties: {
        id: {
          type: 'string',
        },
        someRequiredField: {
          type: ['array', 'null'],
          items: {
            type: 'object',
            additionalProperties: false,
            properties: {
              id: {
                type: ['string', 'null'],
              },
              someRequiredField: {
                type: 'string',
              },
            },
            required: ['someRequiredField'],
          },
        },
      },
      required: ['id'],
      title: 'Test',
    })
  })

  it('should handle block fields with no blocks', async () => {
    // @ts-expect-error
    const config: Config = {
      collections: [
        {
          slug: 'test',
          fields: [
            {
              name: 'blockField',
              type: 'blocks',
              blocks: [],
            },
            {
              name: 'blockFieldRequired',
              type: 'blocks',
              blocks: [],
              required: true,
            },
            {
              name: 'blockFieldWithFields',
              type: 'blocks',
              blocks: [
                {
                  slug: 'test',
                  fields: [
                    {
                      name: 'field',
                      type: 'text',
                    },
                  ],
                },
              ],
            },
            {
              name: 'blockFieldWithFieldsRequired',
              type: 'blocks',
              blocks: [
                {
                  slug: 'test',
                  fields: [
                    {
                      name: 'field',
                      type: 'text',
                      required: true,
                    },
                  ],
                },
              ],
            },
          ],
          timestamps: false,
        },
      ],
    }

    const sanitizedConfig = await sanitizeConfig(config)
    const schema = configToJSONSchema(sanitizedConfig, 'text')

    expect(schema?.definitions?.test).toStrictEqual({
      type: 'object',
      additionalProperties: false,
      properties: {
        id: {
          type: 'string',
        },
        blockField: {
          type: ['array', 'null'],
          items: {},
        },
        blockFieldRequired: {
          type: 'array',
          items: {},
        },
        blockFieldWithFields: {
          type: ['array', 'null'],
          items: {
            oneOf: [
              {
                type: 'object',
                additionalProperties: false,
                properties: {
                  id: {
                    type: ['string', 'null'],
                  },
                  blockName: {
                    type: ['string', 'null'],
                  },
                  blockType: {
                    const: 'test',
                  },
                  field: {
                    type: ['string', 'null'],
                  },
                },
                required: ['blockType'],
              },
            ],
          },
        },
        blockFieldWithFieldsRequired: {
          type: ['array', 'null'],
          items: {
            oneOf: [
              {
                type: 'object',
                additionalProperties: false,
                properties: {
                  id: {
                    type: ['string', 'null'],
                  },
                  blockName: {
                    type: ['string', 'null'],
                  },
                  blockType: {
                    const: 'test',
                  },
                  field: {
                    type: 'string',
                  },
                },
                required: ['blockType', 'field'],
              },
            ],
          },
        },
      },
      required: ['id', 'blockFieldRequired'],
      title: 'Test',
    })
  })

  it('should handle tabs and named tabs with required fields', async () => {
    // @ts-expect-error
    const config: Config = {
      collections: [
        {
          slug: 'test',
          fields: [
            {
              type: 'tabs',
              tabs: [
                {
                  fields: [
                    {
                      name: 'fieldInUnnamedTab',
                      type: 'text',
                    },
                  ],
                  label: 'unnamedTab',
                },
                {
                  name: 'namedTab',
                  fields: [
                    {
                      name: 'fieldInNamedTab',
                      type: 'text',
                    },
                  ],
                  label: 'namedTab',
                },
                {
                  name: 'namedTabWithRequired',
                  fields: [
                    {
                      name: 'fieldInNamedTab',
                      type: 'text',
                      required: true,
                    },
                  ],
                  label: 'namedTabWithRequired',
                },
              ],
            },
          ],
          timestamps: false,
        },
      ],
    }

    const sanitizedConfig = await sanitizeConfig(config)
    const schema = configToJSONSchema(sanitizedConfig, 'text')

    expect(schema?.definitions?.test).toStrictEqual({
      type: 'object',
      additionalProperties: false,
      properties: {
        id: {
          type: 'string',
        },
        fieldInUnnamedTab: {
          type: ['string', 'null'],
        },
        namedTab: {
          type: 'object',
          additionalProperties: false,
          properties: {
            fieldInNamedTab: {
              type: ['string', 'null'],
            },
          },
          required: [],
        },
        namedTabWithRequired: {
          type: 'object',
          additionalProperties: false,
          properties: {
            fieldInNamedTab: {
              type: 'string',
            },
          },
          required: ['fieldInNamedTab'],
        },
      },
      required: ['id', 'namedTabWithRequired'],
      title: 'Test',
    })
  })

  it('should handle custom typescript schema and JSON field schema', async () => {
    const customSchema: JSONSchema4 = {
      type: 'object',
      properties: {
        id: {
          type: 'number',
        },
        required: ['id'],
      },
    }

    const config: Partial<Config> = {
      collections: [
        {
          slug: 'test',
          fields: [
            {
              name: 'withCustom',
              type: 'text',
              typescriptSchema: [() => customSchema],
            },
            {
              name: 'jsonWithSchema',
              type: 'json',
              jsonSchema: {
                fileMatch: ['a://b/foo.json'],
                schema: customSchema,
                uri: 'a://b/foo.json',
              },
            },
          ],
          timestamps: false,
        },
      ],
    }

    const sanitizedConfig = await sanitizeConfig(config as Config)
    const schema = configToJSONSchema(sanitizedConfig, 'text')

    expect(schema?.definitions?.test).toStrictEqual({
      type: 'object',
      additionalProperties: false,
      properties: {
        id: {
          type: 'string',
        },
        jsonWithSchema: customSchema,
        withCustom: customSchema,
      },
      required: ['id'],
      title: 'Test',
    })
  })

  it('should handle same block object being referenced in both collection and config.blocks', async () => {
    const sharedBlock: Block = {
      slug: 'sharedBlock',
      interfaceName: 'SharedBlock',
      fields: [
        {
          name: 'richText',
          type: 'richText',
          editor: () => {
            // stub rich text editor
            return {
              CellComponent: '',
              FieldComponent: '',
              validate: () => true,
            }
          },
        },
      ],
    }

    // @ts-expect-error
    const config: Config = {
      blocks: [sharedBlock],
      collections: [
        {
          slug: 'test',
          fields: [
            {
              name: 'someBlockField',
              type: 'blocks',
              blocks: [sharedBlock],
            },
          ],
          timestamps: false,
        },
      ],
    }

    // Ensure both rich text editor are sanitized
    const sanitizedConfig = await sanitizeConfig(config)
    expect(typeof (sanitizedConfig?.blocks?.[0]?.fields?.[0] as RichTextField)?.editor).toBe(
      'object',
    )
    expect(
      typeof (
        (sanitizedConfig.collections[0].fields[0] as BlocksField)?.blocks?.[0]
          ?.fields?.[0] as RichTextField
      )?.editor,
    ).toBe('object')

    const schema = configToJSONSchema(sanitizedConfig, 'text')

    const expectedBlockSchema = {
      type: 'object',
      additionalProperties: false,
      properties: {
        id: { type: ['string', 'null'] },
        blockName: { type: ['string', 'null'] },
        blockType: { const: 'sharedBlock' },
        richText: { type: ['array', 'null'], items: { type: 'object' } },
      },
      required: ['blockType'],
    }

    expect(schema?.definitions?.test).toStrictEqual({
      type: 'object',
      additionalProperties: false,
      title: 'Test',
      properties: {
        id: {
          type: 'string',
        },
        someBlockField: {
          type: ['array', 'null'],
          items: {
            oneOf: [
              {
                $ref: '#/definitions/SharedBlock',
              },
            ],
          },
        },
      },
      required: ['id'],
    })

    // The definition should still be registered for TypeScript type generation
    expect(schema?.definitions?.SharedBlock).toStrictEqual(expectedBlockSchema)
  })

  it('should allow overriding required to false', async () => {
    // @ts-expect-error
    const config: Config = {
      collections: [
        {
          slug: 'test',
          fields: [
            {
              name: 'title',
              type: 'text',
              required: true,
              defaultValue: 'test',
              typescriptSchema: [
                () => ({
                  type: 'string',
                  required: false,
                }),
              ],
            },
          ],
          timestamps: false,
        },
      ],
    }

    const sanitizedConfig = await sanitizeConfig(config)
    const schema = configToJSONSchema(sanitizedConfig, 'text')

    // @ts-expect-error
    expect(schema.definitions.test.properties.title.required).toStrictEqual(false)
  })

  it('should propagate forceInlineBlocks to nested fields (array, group, tab)', async () => {
    const namedBlock: Block = {
      slug: 'myBlock',
      interfaceName: 'MyBlock',
      fields: [{ name: 'text', type: 'text' }],
    }

    // @ts-expect-error
    const config: Config = {
      collections: [
        {
          slug: 'test',
          fields: [
            {
              name: 'arr',
              type: 'array',
              fields: [{ name: 'blocks', type: 'blocks', blocks: [namedBlock] }],
            },
            {
              name: 'grp',
              type: 'group',
              fields: [{ name: 'blocks', type: 'blocks', blocks: [namedBlock] }],
            },
          ],
          timestamps: false,
        },
      ],
    }

    const sanitizedConfig = await sanitizeConfig(config)

    // Without forceInlineBlocks: blocks field uses $ref
    const schemaDefault = configToJSONSchema(sanitizedConfig, 'text')
    const arrItemsDefault = schemaDefault.definitions!.test.properties!.arr.items as JSONSchema4
    const arrBlocksDefault = (arrItemsDefault.properties!.blocks.items as JSONSchema4).oneOf![0]
    expect(arrBlocksDefault).toStrictEqual({ $ref: '#/definitions/MyBlock' })

    // With forceInlineBlocks: blocks field is inlined, no $ref
    const schemaInline = configToJSONSchema(sanitizedConfig, 'text', undefined, {
      forceInlineBlocks: true,
    })
    const arrItemsInline = schemaInline.definitions!.test.properties!.arr.items as JSONSchema4
    const arrBlocksInline = (arrItemsInline.properties!.blocks.items as JSONSchema4).oneOf![0]
    expect(arrBlocksInline).not.toHaveProperty('$ref')
    expect(arrBlocksInline.properties?.blockType).toStrictEqual({ const: 'myBlock' })

    const grpBlocksInline = (
      schemaInline.definitions!.test.properties!.grp.properties!.blocks.items as JSONSchema4
    ).oneOf![0]
    expect(grpBlocksInline).not.toHaveProperty('$ref')
    expect(grpBlocksInline.properties?.blockType).toStrictEqual({ const: 'myBlock' })
  })

  describe('localized array and block row id descriptions', () => {
    const localization = {
      defaultLocale: 'en',
      locales: ['en', 'es'],
    }

    it('describes per-locale row ids only when describeLocalizedRowIDs is enabled', async () => {
      // @ts-expect-error partial config
      const config: Config = {
        collections: [
          {
            slug: 'pages',
            fields: [
              {
                name: 'localizedItems',
                type: 'array',
                localized: true,
                fields: [{ name: 'label', type: 'text' }],
              },
              {
                name: 'sharedItems',
                type: 'array',
                fields: [{ name: 'label', type: 'text', localized: true }],
              },
              {
                name: 'localizedLayout',
                type: 'blocks',
                localized: true,
                blocks: [
                  {
                    slug: 'hero',
                    fields: [{ name: 'heading', type: 'text' }],
                  },
                ],
              },
              {
                name: 'sharedLayout',
                type: 'blocks',
                blocks: [
                  {
                    slug: 'banner',
                    fields: [{ name: 'heading', type: 'text', localized: true }],
                  },
                ],
              },
            ],
          },
        ],
        localization,
      }

      const sanitizedConfig = await sanitizeConfig(config)

      const defaultSchema = configToJSONSchema(sanitizedConfig, 'text')
      const defaultPage = defaultSchema.definitions!.pages
      expect(
        (defaultPage.properties!.localizedItems.items as JSONSchema4).properties?.id?.description,
      ).toBeUndefined()

      const mcpSchema = configToJSONSchema(sanitizedConfig, 'text', undefined, {
        describeLocalizedRowIDs: true,
        forceInlineBlocks: true,
      })
      const mcpPage = mcpSchema.definitions!.pages

      expect(mcpPage.properties?.id?.description).toBeUndefined()
      expect(
        (mcpPage.properties!.localizedItems.items as JSONSchema4).properties?.id?.description,
      ).toContain('Row IDs belong to one locale.')
      expect(
        (mcpPage.properties!.sharedItems.items as JSONSchema4).properties?.id?.description,
      ).toBeUndefined()

      const localizedBlock = (
        (mcpPage.properties!.localizedLayout.items as JSONSchema4).oneOf as JSONSchema4[]
      )[0]!
      const sharedBlock = (
        (mcpPage.properties!.sharedLayout.items as JSONSchema4).oneOf as JSONSchema4[]
      )[0]!

      expect(localizedBlock.properties?.id?.description).toContain('Row IDs belong to one locale.')
      expect(sharedBlock.properties?.id?.description).toBeUndefined()
    })

    it('propagates localized context through groups, named tabs, and nested arrays/blocks', async () => {
      // @ts-expect-error partial config
      const config: Config = {
        collections: [
          {
            slug: 'pages',
            fields: [
              {
                name: 'localizedGroup',
                type: 'group',
                localized: true,
                fields: [
                  {
                    name: 'nestedItems',
                    type: 'array',
                    fields: [{ name: 'label', type: 'text' }],
                  },
                ],
              },
              {
                type: 'tabs',
                tabs: [
                  {
                    name: 'localizedTab',
                    localized: true,
                    fields: [
                      {
                        name: 'tabBlocks',
                        type: 'blocks',
                        blocks: [{ slug: 'cta', fields: [{ name: 'text', type: 'text' }] }],
                      },
                    ],
                  },
                ],
              },
              {
                name: 'sharedOuter',
                type: 'array',
                fields: [
                  {
                    name: 'localizedInner',
                    type: 'array',
                    localized: true,
                    fields: [{ name: 'label', type: 'text' }],
                  },
                ],
              },
              {
                name: 'localizedOuter',
                type: 'array',
                localized: true,
                fields: [
                  {
                    name: 'inheritedInner',
                    type: 'array',
                    fields: [{ name: 'label', type: 'text' }],
                  },
                ],
              },
            ],
          },
        ],
        localization,
      }

      const sanitizedConfig = await sanitizeConfig(config)
      const mcpSchema = configToJSONSchema(sanitizedConfig, 'text', undefined, {
        describeLocalizedRowIDs: true,
        forceInlineBlocks: true,
      })
      const mcpPage = mcpSchema.definitions!.pages

      expect(
        (mcpPage.properties!.localizedGroup.properties!.nestedItems.items as JSONSchema4).properties
          ?.id?.description,
      ).toContain('Row IDs belong to one locale.')

      const tabBlock = (
        (mcpPage.properties!.localizedTab.properties!.tabBlocks.items as JSONSchema4)
          .oneOf as JSONSchema4[]
      )[0]!
      expect(tabBlock.properties?.id?.description).toContain('Row IDs belong to one locale.')

      const sharedOuterItems = mcpPage.properties!.sharedOuter.items as JSONSchema4
      expect(sharedOuterItems.properties?.id?.description).toBeUndefined()
      expect(
        (sharedOuterItems.properties!.localizedInner.items as JSONSchema4).properties?.id
          ?.description,
      ).toContain('Row IDs belong to one locale.')

      const localizedOuterItems = mcpPage.properties!.localizedOuter.items as JSONSchema4
      expect(localizedOuterItems.properties?.id?.description).toContain(
        'Row IDs belong to one locale.',
      )
      expect(
        (localizedOuterItems.properties!.inheritedInner.items as JSONSchema4).properties?.id
          ?.description,
      ).toContain('Row IDs belong to one locale.')
    })

    it('keeps localized and non-localized arrays distinct when they share an interfaceName', async () => {
      // @ts-expect-error partial config
      const config: Config = {
        collections: [
          {
            slug: 'pages',
            fields: [
              {
                name: 'sharedNav',
                type: 'array',
                interfaceName: 'NavLinks',
                fields: [{ name: 'label', type: 'text' }],
              },
              {
                name: 'localizedNav',
                type: 'array',
                interfaceName: 'NavLinks',
                localized: true,
                fields: [{ name: 'label', type: 'text' }],
              },
            ],
          },
        ],
        localization,
      }

      const sanitizedConfig = await sanitizeConfig(config)
      const mcpSchema = configToJSONSchema(sanitizedConfig, 'text', undefined, {
        describeLocalizedRowIDs: true,
        forceInlineBlocks: true,
      })
      const mcpPage = mcpSchema.definitions!.pages

      const resolveSchema = (node: JSONSchema4 | undefined): JSONSchema4 | undefined => {
        if (node?.$ref?.startsWith('#/definitions/')) {
          return mcpSchema.definitions?.[node.$ref.slice('#/definitions/'.length)] as
            | JSONSchema4
            | undefined
        }
        return node
      }

      const sharedNav = resolveSchema(mcpPage.properties?.sharedNav)
      const localizedNav = resolveSchema(mcpPage.properties?.localizedNav)

      expect((sharedNav?.items as JSONSchema4)?.properties?.id?.description).toBeUndefined()
      expect((localizedNav?.items as JSONSchema4)?.properties?.id?.description).toContain(
        'Row IDs belong to one locale.',
      )
    })

    it('keeps a localized array with a unique interfaceName inline so MCP sees the id description', async () => {
      // @ts-expect-error partial config
      const config: Config = {
        collections: [
          {
            slug: 'pages',
            fields: [
              {
                name: 'localizedNav',
                type: 'array',
                interfaceName: 'UniqueLocalizedNav',
                localized: true,
                fields: [{ name: 'label', type: 'text' }],
              },
              {
                name: 'localizedGroup',
                type: 'group',
                interfaceName: 'UniqueLocalizedGroup',
                localized: true,
                fields: [
                  {
                    name: 'items',
                    type: 'array',
                    interfaceName: 'UniqueNestedNav',
                    fields: [{ name: 'label', type: 'text' }],
                  },
                ],
              },
            ],
          },
        ],
        localization,
      }

      const sanitizedConfig = await sanitizeConfig(config)
      const mcpSchema = configToJSONSchema(sanitizedConfig, 'text', undefined, {
        describeLocalizedRowIDs: true,
        forceInlineBlocks: true,
      })
      const mcpPage = mcpSchema.definitions!.pages

      expect(mcpPage.properties?.localizedNav?.$ref).toBeUndefined()
      expect(
        (mcpPage.properties?.localizedNav?.items as JSONSchema4)?.properties?.id?.description,
      ).toContain('Row IDs belong to one locale.')

      expect(mcpPage.properties?.localizedGroup?.$ref).toBeUndefined()
      const nestedItems = mcpPage.properties?.localizedGroup?.properties?.items
      expect(nestedItems?.$ref).toBeUndefined()
      expect((nestedItems?.items as JSONSchema4)?.properties?.id?.description).toContain(
        'Row IDs belong to one locale.',
      )
    })

    it('does not add row id descriptions when localization is disabled', async () => {
      // @ts-expect-error partial config
      const config: Config = {
        collections: [
          {
            slug: 'pages',
            fields: [
              {
                name: 'items',
                type: 'array',
                localized: true,
                fields: [{ name: 'label', type: 'text' }],
              },
            ],
          },
        ],
      }

      const sanitizedConfig = await sanitizeConfig(config)
      const mcpSchema = configToJSONSchema(sanitizedConfig, 'text', undefined, {
        describeLocalizedRowIDs: true,
        forceInlineBlocks: true,
      })
      const mcpPage = mcpSchema.definitions!.pages

      expect(
        (mcpPage.properties!.items.items as JSONSchema4).properties?.id?.description,
      ).toBeUndefined()
    })

    it('preserves a custom id field description inside a localized array', async () => {
      // @ts-expect-error partial config
      const config: Config = {
        collections: [
          {
            slug: 'pages',
            fields: [
              {
                name: 'items',
                type: 'array',
                localized: true,
                fields: [
                  {
                    name: 'id',
                    type: 'text',
                    admin: { description: 'Custom row identifier.' },
                  },
                  { name: 'label', type: 'text' },
                ],
              },
            ],
          },
        ],
        localization,
      }

      const sanitizedConfig = await sanitizeConfig(config)
      const mcpSchema = configToJSONSchema(sanitizedConfig, 'text', undefined, {
        describeLocalizedRowIDs: true,
        forceInlineBlocks: true,
      })
      const mcpPage = mcpSchema.definitions!.pages

      const idDescription = (mcpPage.properties!.items.items as JSONSchema4).properties?.id
        ?.description
      expect(idDescription).toContain('Custom row identifier.')
      expect(idDescription).toContain('Row IDs belong to one locale.')
    })
  })
})
