import type { JSONSchema4 } from 'json-schema'
import { compile } from 'json-schema-to-typescript'
import { describe, it, expect } from 'vitest'

import type { Config } from '../config/types.js'
import type { Block, BlocksField, JSONField, RichTextField } from '../fields/config/types.js'

import { sanitizeConfig } from '../config/sanitize.js'
import {
  configToJSONSchema,
  entityToJSONSchema,
  entityToStandaloneJSONSchema,
  fieldsToJSONSchema,
  registerBlockInterface,
} from './configToJSONSchema.js'

describe('configToJSONSchema', () => {
  it('should generate never for empty supported timezones', async () => {
    const config = sanitizeConfig({
      admin: {
        timezones: {
          defaultTimezone: 'Europe/London',
          supportedTimezones: [],
        },
      },
      collections: [],
    } as Config)
    const { jsonSchema } = configToJSONSchema(config, 'text')
    const types = await compile(jsonSchema, 'Config', { unreachableDefinitions: true })

    expect(types).toContain('export type SupportedTimezones = never;')
  })

  it('should handle optional arrays with required fields', () => {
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
          authorship: false,
          timestamps: false,
          versions: false,
        },
      ],
    }

    const sanitizedConfig = sanitizeConfig(config)
    const { jsonSchema: schema } = configToJSONSchema(sanitizedConfig, 'text')

    expect(schema?.$defs?.test).toStrictEqual({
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

  it('should generate separate input types when generateInputTypes is enabled', () => {
    // @ts-expect-error partial config
    const config: Config = {
      collections: [
        { slug: 'authors', fields: [{ name: 'name', type: 'text' }] },
        { slug: 'categories', fields: [{ name: 'title', type: 'text' }] },
        {
          slug: 'posts',
          fields: [
            { name: 'title', type: 'text', required: true },
            {
              name: 'status',
              type: 'select',
              defaultValue: 'draft',
              options: ['draft', 'published'],
              required: true,
            },
            { name: 'author', type: 'relationship', relationTo: 'authors' },
            { name: 'categories', type: 'relationship', hasMany: true, relationTo: 'categories' },
          ],
          authorship: false,
        },
      ],
      typescript: { generateInputTypes: true },
    }

    const sanitizedConfig = sanitizeConfig(config)
    const { jsonSchema: schema } = configToJSONSchema(sanitizedConfig, 'text')

    // Output (read) shape is unchanged: relationships may be populated, managed fields are present,
    // and a required field with a defaultValue stays required.
    const postsOutput = schema?.$defs?.posts as JSONSchema4
    expect(postsOutput.title).toBe('Post')
    expect(postsOutput.properties!.author).toStrictEqual({
      oneOf: [{ type: ['string', 'null'] }, { $ref: '#/$defs/authors' }],
    })
    expect(postsOutput.properties!.categories).toStrictEqual({
      type: ['array', 'null'],
      items: { oneOf: [{ type: 'string' }, { $ref: '#/$defs/categories' }] },
    })
    expect(postsOutput.required).toStrictEqual(['id', 'title', 'status', 'updatedAt', 'createdAt'])

    // Input (write) shape: relationships are ID-only, the defaultValue field is optional, `id` is
    // optional, and createdAt/updatedAt are dropped. `id` and the defaulted `status` are optional
    // but NOT nullable - nullability follows the read shape, where they're non-null.
    expect(schema?.$defs?.posts_input).toStrictEqual({
      type: 'object',
      additionalProperties: false,
      properties: {
        id: { type: 'string' },
        title: { type: 'string' },
        status: { type: 'string', enum: ['draft', 'published'] },
        author: { type: ['string', 'null'] },
        categories: { type: ['array', 'null'], items: { type: 'string' } },
      },
      required: ['title'],
      title: 'PostInput',
    })

    // The Config type exposes input shapes under `collectionsInput`.
    expect((schema?.properties?.collectionsInput as JSONSchema4)?.properties?.posts).toStrictEqual({
      $ref: '#/$defs/posts_input',
    })
  })

  it('should keep _status in the input schema for draft-enabled entities', () => {
    // @ts-expect-error partial config
    const config: Config = {
      collections: [
        {
          slug: 'posts',
          fields: [{ name: 'title', type: 'text', required: true }],
          versions: { drafts: true },
        },
      ],
    }

    const sanitizedConfig = sanitizeConfig(config)
    const entity = sanitizedConfig.collections[0]!
    const schema = entityToStandaloneJSONSchema({
      config: sanitizedConfig,
      defaultIDType: 'text',
      entity,
      variant: 'input',
    })

    expect(schema.properties?._status).toMatchObject({
      enum: ['draft', 'published'],
    })
    expect(schema.required).not.toContain('_status')
    expect(schema.properties?.createdAt).toBeUndefined()
    expect(schema.properties?.updatedAt).toBeUndefined()
  })

  it('should skip input types by default and generate them when enabled', () => {
    // @ts-expect-error partial config
    const offByDefault: Config = {
      collections: [{ slug: 'posts', fields: [{ name: 'title', type: 'text' }] }],
    }
    const { jsonSchema: defaultSchema } = configToJSONSchema(sanitizeConfig(offByDefault), 'text')
    expect(defaultSchema?.$defs?.posts_input).toBeUndefined()
    expect(defaultSchema?.properties?.collectionsInput).toBeUndefined()

    // @ts-expect-error partial config
    const enabled: Config = {
      collections: [{ slug: 'posts', fields: [{ name: 'title', type: 'text' }] }],
      typescript: { generateInputTypes: true },
    }
    const { jsonSchema: enabledSchema } = configToJSONSchema(sanitizeConfig(enabled), 'text')
    expect(enabledSchema?.$defs?.posts_input).toBeDefined()
    expect(enabledSchema?.properties?.collectionsInput).toBeDefined()
  })

  it('should generate Input-suffixed definitions for named interfaces and blocks', () => {
    // @ts-expect-error partial config
    const config: Config = {
      collections: [
        { slug: 'authors', fields: [{ name: 'name', type: 'text' }] },
        {
          slug: 'pages',
          fields: [
            {
              name: 'meta',
              type: 'group',
              interfaceName: 'Meta',
              fields: [{ name: 'author', type: 'relationship', relationTo: 'authors' }],
            },
            {
              name: 'layout',
              type: 'blocks',
              blocks: [
                {
                  slug: 'hero',
                  fields: [
                    { name: 'heading', type: 'text', required: true },
                    { name: 'cta', type: 'relationship', relationTo: 'authors' },
                  ],
                },
              ],
            },
          ],
        },
      ],
      typescript: { generateInputTypes: true },
    }

    const sanitizedConfig = sanitizeConfig(config)
    const { jsonSchema: schema } = configToJSONSchema(sanitizedConfig, 'text')

    // Read-shaped named interface keeps the populated-doc union...
    expect((schema?.$defs?.Meta as JSONSchema4).properties!.author).toStrictEqual({
      oneOf: [{ type: ['string', 'null'] }, { $ref: '#/$defs/authors' }],
    })
    // ...and a separate `Input` definition is ID-only, so the two don't collide.
    expect((schema?.$defs?.MetaInput as JSONSchema4).properties!.author).toStrictEqual({
      type: ['string', 'null'],
    })

    // Blocks get the same treatment: read-shaped `Hero`, write-shaped `HeroInput`.
    const heroInput = schema?.$defs?.HeroInput as JSONSchema4
    expect(heroInput.properties!.cta).toStrictEqual({ type: ['string', 'null'] })
    expect(heroInput.required).toStrictEqual(['blockType', 'heading'])
    expect((schema?.$defs?.Hero as JSONSchema4).properties!.cta).toStrictEqual({
      oneOf: [{ type: ['string', 'null'] }, { $ref: '#/$defs/authors' }],
    })
  })

  it('should share one definition, titled after it, for json fields with the same interfaceName', () => {
    const jsonField: JSONField = {
      name: 'settings',
      type: 'json',
      interfaceName: 'SharedSettings',
      jsonSchema: {
        fileMatch: ['a://b'],
        schema: { type: 'object', title: 'Settings' },
        uri: 'a://b',
      },
    }
    // @ts-expect-error partial config
    const config: Config = {
      collections: [
        { slug: 'posts', fields: [jsonField] },
        { slug: 'pages', fields: [{ ...jsonField, required: true }] },
      ],
      typescript: { generateInputTypes: true },
    }

    const { jsonSchema: schema } = configToJSONSchema(sanitizeConfig(config), 'text')

    // json-schema-to-typescript names a type after its `title`, ahead of its $defs key.
    expect(schema?.$defs?.SharedSettings).toStrictEqual({ type: 'object', title: 'SharedSettings' })
    const reference = { $ref: '#/$defs/SharedSettings' }

    for (const slug of ['posts', 'pages', 'pages_input']) {
      expect(schema.$defs?.[slug]?.properties?.settings).toStrictEqual(reference)
    }
    expect(schema.$defs?.posts_input?.properties?.settings).toStrictEqual({
      anyOf: [reference, { type: 'null' }],
    })
  })

  it('passes the variant to field-level jsonSchema transforms', () => {
    // @ts-expect-error partial config
    const config: Config = {
      collections: [
        {
          slug: 'posts',
          fields: [
            {
              name: 'custom',
              type: 'text',
              jsonSchema: [({ jsonSchema, variant }) => ({ ...jsonSchema, description: variant })],
            },
          ],
        },
      ],
      typescript: { generateInputTypes: true },
    }

    const sanitizedConfig = sanitizeConfig(config)
    const { jsonSchema: schema } = configToJSONSchema(sanitizedConfig, 'text')

    expect((schema?.$defs?.posts as JSONSchema4).properties!.custom.description).toBe('output')
    expect((schema?.$defs?.posts_input as JSONSchema4).properties!.custom.description).toBe('input')
  })

  it('should handle block fields with no blocks', () => {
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
                  slug: 'testRequired',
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
          authorship: false,
          timestamps: false,
          versions: false,
        },
      ],
    }

    const sanitizedConfig = sanitizeConfig(config)
    const { jsonSchema: schema } = configToJSONSchema(sanitizedConfig, 'text')

    expect(schema?.$defs?.test).toStrictEqual({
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
            oneOf: [{ $ref: '#/$defs/Test' }],
          },
        },
        blockFieldWithFieldsRequired: {
          type: ['array', 'null'],
          items: {
            oneOf: [{ $ref: '#/$defs/TestRequired' }],
          },
        },
      },
      required: ['id', 'blockFieldRequired'],
      title: 'Test',
    })
  })

  it('keeps the first block interface name clean and content-hashes the colliding one', () => {
    // @ts-expect-error - partial config for testing
    const config: Config = {
      collections: [
        {
          slug: 'pages',
          fields: [
            {
              name: 'layout',
              type: 'blocks',
              blocks: [
                { slug: 'hero', fields: [{ name: 'title', type: 'text' }] },
                { slug: 'cta', fields: [{ name: 'label', type: 'text' }] },
              ],
            },
          ],
          timestamps: false,
          versions: false,
        },
        {
          slug: 'posts',
          fields: [
            {
              name: 'layout',
              type: 'blocks',
              // Same slug `hero`, DIFFERENT fields → name collision with pages' hero.
              blocks: [{ slug: 'hero', fields: [{ name: 'heading', type: 'text' }] }],
            },
          ],
          timestamps: false,
          versions: false,
        },
      ],
    }

    const sanitizedConfig = sanitizeConfig(config)
    const { jsonSchema: schema } = configToJSONSchema(sanitizedConfig, 'text')
    const defs = schema.$defs!

    // The first `hero` keeps the clean name; the unique block is unaffected.
    expect(defs.Hero).toBeDefined()
    expect(defs.Cta).toBeDefined()

    // Only the second, differently-shaped `hero` is disambiguated with a content hash.
    const hashedHeroNames = Object.keys(defs).filter((k) => /^Hero_[0-9A-F]{8}$/.test(k))
    expect(hashedHeroNames).toHaveLength(1)

    // The disambiguated interface carries the explanatory JSDoc note; the clean one does not.
    expect((defs[hashedHeroNames[0]!] as { description?: string }).description).toContain(
      'content hash',
    )
    expect((defs.Hero as { description?: string }).description).toBeUndefined()

    // Each collection's block field references its own block's interface.
    const refsOf = (slug: string): string[] =>
      (
        defs[slug] as { properties: { layout: { items: { oneOf: Array<{ $ref: string }> } } } }
      ).properties.layout.items.oneOf.map((r) => r.$ref)
    expect(refsOf('pages')).toContain('#/$defs/Hero')
    expect(refsOf('pages')).toContain('#/$defs/Cta')
    expect(refsOf('posts')).toStrictEqual([`#/$defs/${hashedHeroNames[0]}`])

    // Hashing is deterministic: regenerating yields identical names.
    const { jsonSchema: schema2 } = configToJSONSchema(sanitizedConfig, 'text')
    expect(
      Object.keys(schema2.$defs!)
        .filter((k) => /^Hero/.test(k))
        .sort(),
    ).toStrictEqual(
      Object.keys(defs)
        .filter((k) => /^Hero/.test(k))
        .sort(),
    )
  })

  it('should handle tabs and named tabs with required fields', () => {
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
          authorship: false,
          timestamps: false,
          versions: false,
        },
      ],
    }

    const sanitizedConfig = sanitizeConfig(config)
    const { jsonSchema: schema } = configToJSONSchema(sanitizedConfig, 'text')

    expect(schema?.$defs?.test).toStrictEqual({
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

  it('should handle custom typescript schema and JSON field schema', () => {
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
      typescript: { generateInputTypes: true },
      collections: [
        {
          slug: 'test',
          fields: [
            {
              name: 'withCustom',
              type: 'text',
              jsonSchema: [() => customSchema],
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
          authorship: false,
          timestamps: false,
          versions: false,
        },
      ],
    }

    const sanitizedConfig = sanitizeConfig(config as Config)
    const { jsonSchema: schema } = configToJSONSchema(sanitizedConfig, 'text')

    expect(schema?.$defs?.test).toStrictEqual({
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
    expect(schema?.$defs?.test_input?.properties?.jsonWithSchema).toStrictEqual({
      anyOf: [customSchema, { type: 'null' }],
    })
  })

  it('should handle same block object being referenced in both collection and config.blocks', () => {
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
          authorship: false,
          timestamps: false,
          versions: false,
        },
      ],
    }

    // Ensure both rich text editor are sanitized
    const sanitizedConfig = sanitizeConfig(config)
    expect(typeof (sanitizedConfig?.blocks?.[0]?.fields?.[0] as RichTextField)?.editor).toBe(
      'object',
    )
    expect(
      typeof (
        (sanitizedConfig.collections[0].fields[0] as BlocksField)?.blocks?.[0]
          ?.fields?.[0] as RichTextField
      )?.editor,
    ).toBe('object')

    const { jsonSchema: schema } = configToJSONSchema(sanitizedConfig, 'text')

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

    expect(schema?.$defs?.test).toStrictEqual({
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
                $ref: '#/$defs/SharedBlock',
              },
            ],
          },
        },
      },
      required: ['id'],
    })

    // The definition should still be registered for TypeScript type generation
    expect(schema?.$defs?.SharedBlock).toStrictEqual(expectedBlockSchema)
  })

  it('throws when two different blocks set the same interfaceName', () => {
    const config: Config = {
      collections: [
        {
          slug: 'test',
          fields: [
            {
              name: 'blocksField',
              type: 'blocks',
              blocks: [
                {
                  slug: 'blockA',
                  fields: [{ name: 'title', type: 'text' }],
                  interfaceName: 'Hero',
                },
                {
                  slug: 'blockB',
                  fields: [{ name: 'subtitle', type: 'number' }],
                  interfaceName: 'Hero',
                },
              ],
            },
          ],
          timestamps: false,
          versions: false,
        },
      ],
    } as unknown as Config

    expect(() => configToJSONSchema(sanitizeConfig(config), 'text')).toThrow('interfaceName "Hero"')
  })

  it('appends a hash when the same block generates a different shape somewhere else', () => {
    // Rich text editors register blocks with a required `id`, unlike blocks fields.
    const blockSchema = (required: string[]): JSONSchema4 => ({
      type: 'object',
      additionalProperties: false,
      properties: {
        id: { type: 'string' },
        blockType: { type: 'string', const: 'mediaBlock' },
      },
      required,
    })
    const block = { slug: 'mediaBlock', interfaceName: 'MediaBlock' }
    const interfaceNameDefinitions = new Map<string, JSONSchema4>()

    expect(
      registerBlockInterface(block, blockSchema(['blockType']), interfaceNameDefinitions),
    ).toBe('MediaBlock')
    expect(
      registerBlockInterface(block, blockSchema(['id', 'blockType']), interfaceNameDefinitions),
    ).toMatch(/^MediaBlock_[0-9A-F]{8}$/)
  })

  it('throws when separate blocks with the same slug set the same interfaceName', () => {
    const heroBlock = (fieldName: string) => ({
      slug: 'hero',
      interfaceName: 'Hero',
      fields: [{ name: fieldName, type: 'text' as const }],
    })
    // @ts-expect-error partial config
    const config: Config = {
      collections: [
        {
          slug: 'posts',
          fields: [{ name: 'layout', type: 'blocks', blocks: [heroBlock('title')] }],
        },
        {
          slug: 'pages',
          fields: [{ name: 'layout', type: 'blocks', blocks: [heroBlock('heading')] }],
        },
      ],
    }

    expect(() => configToJSONSchema(sanitizeConfig(config), 'text')).toThrow('interfaceName "Hero"')
  })

  it('shares the input interface of fields with the same interfaceName that only differ in descriptions', () => {
    const metaGroup = (description?: string) => ({
      name: 'meta',
      type: 'group' as const,
      interfaceName: 'SharedMeta',
      fields: [{ name: 'title', type: 'text' as const, admin: { description } }],
    })
    // @ts-expect-error partial config
    const config: Config = {
      collections: [
        { slug: 'posts', fields: [metaGroup('Shown in search results')] },
        { slug: 'pages', fields: [metaGroup()] },
      ],
      typescript: { generateInputTypes: true },
    }

    const { jsonSchema } = configToJSONSchema(sanitizeConfig(config), 'text')

    expect(Object.keys(jsonSchema.$defs!)).not.toContain('SharedMetaInput')
  })

  it('throws when two fields set the same interfaceName with different fields', () => {
    // @ts-expect-error partial config
    const config: Config = {
      collections: [
        {
          slug: 'posts',
          fields: [
            {
              name: 'meta',
              type: 'group',
              interfaceName: 'SharedMeta',
              fields: [{ name: 'title', type: 'text' }],
            },
          ],
        },
        {
          slug: 'pages',
          fields: [
            {
              name: 'meta',
              type: 'group',
              interfaceName: 'SharedMeta',
              fields: [{ name: 'count', type: 'number' }],
            },
          ],
        },
      ],
    }

    expect(() => configToJSONSchema(sanitizeConfig(config), 'text')).toThrow(
      'interfaceName "SharedMeta"',
    )
  })

  it('shares one definition for fields with the same interfaceName that only differ in descriptions', () => {
    const metaGroup = (description?: string) => ({
      name: 'meta',
      type: 'group' as const,
      interfaceName: 'SharedMeta',
      fields: [{ name: 'title', type: 'text' as const, admin: { description } }],
    })
    // @ts-expect-error partial config
    const config: Config = {
      collections: [
        { slug: 'posts', fields: [metaGroup('Shown in search results')] },
        { slug: 'pages', fields: [metaGroup()] },
      ],
    }

    const { jsonSchema } = configToJSONSchema(sanitizeConfig(config), 'text')

    expect((jsonSchema.$defs?.SharedMeta as JSONSchema4).properties!.title!.description).toBe(
      'Shown in search results',
    )
    for (const slug of ['posts', 'pages']) {
      expect((jsonSchema.$defs?.[slug] as JSONSchema4).properties!.meta).toStrictEqual({
        $ref: '#/$defs/SharedMeta',
      })
    }
  })

  it("throws when an interfaceName matches a collection's interface name", () => {
    // @ts-expect-error partial config
    const config: Config = {
      collections: [
        { slug: 'meta', fields: [{ name: 'title', type: 'text' }] },
        {
          slug: 'posts',
          fields: [
            {
              name: 'seo',
              type: 'group',
              interfaceName: 'Meta',
              fields: [{ name: 'title', type: 'text' }],
            },
          ],
        },
      ],
    }

    expect(() => configToJSONSchema(sanitizeConfig(config), 'text')).toThrow('interfaceName "Meta"')
  })

  it('shares one definition for fields with the same interfaceName whose fields are in a different order', () => {
    const metaGroup = (fields: { name: string; type: 'number' | 'text' }[]) => ({
      name: 'meta',
      type: 'group' as const,
      interfaceName: 'SharedMeta',
      fields,
    })
    // @ts-expect-error partial config
    const config: Config = {
      collections: [
        {
          slug: 'posts',
          fields: [
            metaGroup([
              { name: 'title', type: 'text' },
              { name: 'count', type: 'number' },
            ]),
          ],
        },
        {
          slug: 'pages',
          fields: [
            metaGroup([
              { name: 'count', type: 'number' },
              { name: 'title', type: 'text' },
            ]),
          ],
        },
      ],
    }

    const { jsonSchema } = configToJSONSchema(sanitizeConfig(config), 'text')

    expect(Object.keys((jsonSchema.$defs?.SharedMeta as JSONSchema4).properties!)).toEqual([
      'title',
      'count',
    ])
  })

  it('throws when json fields with the same interfaceName have different const values', () => {
    const jsonField = (description: string) => ({
      name: 'settings',
      type: 'json' as const,
      interfaceName: 'SharedSettings',
      jsonSchema: {
        fileMatch: ['a://b'],
        schema: { const: { description } },
        uri: 'a://b',
      },
    })
    // @ts-expect-error partial config
    const config: Config = {
      collections: [
        { slug: 'posts', fields: [jsonField('first')] },
        { slug: 'pages', fields: [jsonField('second')] },
      ],
    }

    expect(() => configToJSONSchema(sanitizeConfig(config), 'text')).toThrow(
      'interfaceName "SharedSettings"',
    )
  })

  it('throws when json fields with the same interfaceName have const arrays in a different order', () => {
    const jsonField = (value: string[]) => ({
      name: 'settings',
      type: 'json' as const,
      interfaceName: 'SharedSettings',
      jsonSchema: { fileMatch: ['a://b'], schema: { const: value }, uri: 'a://b' },
    })
    // @ts-expect-error partial config
    const config: Config = {
      collections: [
        { slug: 'posts', fields: [jsonField(['a', 'b'])] },
        { slug: 'pages', fields: [jsonField(['b', 'a'])] },
      ],
    }

    expect(() => configToJSONSchema(sanitizeConfig(config), 'text')).toThrow(
      'interfaceName "SharedSettings"',
    )
  })

  it('throws when an interfaceName matches the select interface of another one', () => {
    const group = (interfaceName: string) => ({
      name: interfaceName,
      type: 'group' as const,
      interfaceName,
      fields: [{ name: 'title', type: 'text' as const }],
    })
    // @ts-expect-error partial config
    const config: Config = {
      collections: [{ slug: 'posts', fields: [group('Meta_select'), group('Meta')] }],
    }

    expect(() => configToJSONSchema(sanitizeConfig(config), 'text')).toThrow(
      'interfaceName "Meta_select"',
    )
  })

  it("throws when an interfaceName's input interface matches a collection's interface name", () => {
    // @ts-expect-error partial config
    const config: Config = {
      collections: [
        {
          slug: 'posts',
          fields: [
            {
              name: 'seo',
              type: 'group',
              interfaceName: 'Meta',
              fields: [{ name: 'author', type: 'relationship', relationTo: 'posts' }],
            },
          ],
        },
        { slug: 'metas', fields: [], typescript: { interface: 'MetaInput' } },
      ],
      typescript: { generateInputTypes: true },
    }

    expect(() => configToJSONSchema(sanitizeConfig(config), 'text')).toThrow(
      'interfaceName "MetaInput"',
    )
  })

  it('throws when json fields with the same interfaceName differ in a pattern property named description', () => {
    const jsonField = (type: string) => ({
      name: 'settings',
      type: 'json' as const,
      interfaceName: 'SharedSettings',
      jsonSchema: {
        fileMatch: ['a://b'],
        schema: { type: 'object', patternProperties: { description: { type } } },
        uri: 'a://b',
      },
    })
    // @ts-expect-error partial config
    const config: Config = {
      collections: [
        { slug: 'posts', fields: [jsonField('string')] },
        { slug: 'pages', fields: [jsonField('number')] },
      ],
    }

    expect(() => configToJSONSchema(sanitizeConfig(config), 'text')).toThrow(
      'interfaceName "SharedSettings"',
    )
  })

  it("throws when a block's input interface matches a job task's interface name", () => {
    // @ts-expect-error partial config
    const config: Config = {
      collections: [
        {
          slug: 'posts',
          fields: [
            {
              name: 'layout',
              type: 'blocks',
              blocks: [
                {
                  slug: 'hero',
                  interfaceName: 'Hero',
                  fields: [{ name: 'post', type: 'relationship', relationTo: 'posts' }],
                },
              ],
            },
          ],
        },
      ],
      jobs: {
        tasks: [
          {
            slug: 'sendEmail',
            handler: () => ({ output: {} }),
            inputSchema: [],
            interfaceName: 'HeroInput',
          },
        ],
      },
      typescript: { generateInputTypes: true },
    }

    expect(() => configToJSONSchema(sanitizeConfig(config), 'text')).toThrow(
      'interfaceName "HeroInput"',
    )
  })

  it('throws when an interfaceName matches the root Config interface', () => {
    // @ts-expect-error partial config
    const config: Config = {
      collections: [
        {
          slug: 'posts',
          fields: [
            {
              name: 'settings',
              type: 'group',
              interfaceName: 'Config',
              fields: [{ name: 'title', type: 'text' }],
            },
          ],
        },
      ],
    }

    expect(() => configToJSONSchema(sanitizeConfig(config), 'text')).toThrow(
      'interfaceName "Config"',
    )
  })

  it("throws when an interfaceName matches a job task's interface name", () => {
    // @ts-expect-error partial config
    const config: Config = {
      collections: [
        {
          slug: 'posts',
          fields: [
            {
              name: 'seo',
              type: 'group',
              interfaceName: 'TaskSendEmail',
              fields: [{ name: 'title', type: 'text' }],
            },
          ],
        },
      ],
      jobs: {
        tasks: [{ slug: 'sendEmail', handler: () => ({ output: {} }), inputSchema: [] }],
      },
    }

    expect(() => configToJSONSchema(sanitizeConfig(config), 'text')).toThrow(
      'interfaceName "TaskSendEmail"',
    )
  })

  it("throws when an interfaceName matches a collection's input interface name", () => {
    // @ts-expect-error partial config
    const config: Config = {
      collections: [
        {
          slug: 'posts',
          fields: [
            {
              name: 'seo',
              type: 'group',
              interfaceName: 'PostInput',
              fields: [{ name: 'title', type: 'text' }],
            },
          ],
        },
      ],
      typescript: { generateInputTypes: true },
    }

    expect(() => configToJSONSchema(sanitizeConfig(config), 'text')).toThrow(
      'interfaceName "PostInput"',
    )
  })

  it("throws when an interfaceName matches a collection's definition key", () => {
    // @ts-expect-error partial config
    const config: Config = {
      collections: [
        {
          slug: 'posts',
          fields: [
            {
              name: 'seo',
              type: 'group',
              interfaceName: 'posts',
              fields: [{ name: 'title', type: 'text' }],
            },
          ],
        },
      ],
    }

    expect(() => configToJSONSchema(sanitizeConfig(config), 'text')).toThrow(
      'interfaceName "posts"',
    )
  })

  it('throws when an interfaceName matches a type written as raw TypeScript', () => {
    // @ts-expect-error partial config
    const config: Config = {
      collections: [
        {
          slug: 'posts',
          fields: [
            {
              name: 'seo',
              type: 'group',
              interfaceName: 'EditorNode',
              fields: [{ name: 'title', type: 'text' }],
            },
            {
              name: 'content',
              type: 'richText',
              editor: () => ({
                CellComponent: '',
                FieldComponent: '',
                jsonSchema: ({ typeStringDefinitions }) => {
                  typeStringDefinitions.add('export interface EditorNode {\n  type: string\n}')
                  return { type: 'object' }
                },
                validate: () => true,
              }),
            },
          ],
        },
      ],
    }

    expect(() => configToJSONSchema(sanitizeConfig(config), 'text')).toThrow(
      'interfaceName "EditorNode"',
    )
  })

  it('reuses one definition when the same block is registered more than once', () => {
    // Reusing one block across fields registers an identical schema each time, so it dedupes.
    const heroBlock = {
      slug: 'hero',
      fields: [{ name: 'title', type: 'text' }],
      interfaceName: 'Hero',
    }
    const config: Config = {
      collections: [
        {
          slug: 'test',
          fields: [
            { name: 'a', type: 'blocks', blocks: [heroBlock] },
            { name: 'b', type: 'blocks', blocks: [heroBlock] },
          ],
          timestamps: false,
          versions: false,
        },
      ],
    } as unknown as Config

    const sanitizedConfig = sanitizeConfig(config)
    const { jsonSchema } = configToJSONSchema(sanitizedConfig, 'text')

    const heroNames = Object.keys(jsonSchema.$defs!).filter((k) => /^Hero(_[0-9A-F]{8})?$/.test(k))
    expect(heroNames).toEqual(['Hero'])
  })

  it('should allow overriding required to false', () => {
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
              jsonSchema: [
                () => ({
                  type: 'string',
                  required: false,
                }),
              ],
            },
          ],
          timestamps: false,
          versions: false,
        },
      ],
    }

    const sanitizedConfig = sanitizeConfig(config)
    const { jsonSchema: schema } = configToJSONSchema(sanitizedConfig, 'text')

    // @ts-expect-error
    expect(schema.$defs.test.properties.title.required).toStrictEqual(false)
  })

  it('should propagate forceInlineBlocks to nested fields (array, group, tab)', () => {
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
          versions: false,
        },
      ],
    }

    const sanitizedConfig = sanitizeConfig(config)

    // Without forceInlineBlocks: blocks field uses $ref
    const { jsonSchema: schemaDefault } = configToJSONSchema(sanitizedConfig, 'text')
    const arrItemsDefault = schemaDefault.$defs!.test.properties!.arr.items as JSONSchema4
    const arrBlocksDefault = (arrItemsDefault.properties!.blocks.items as JSONSchema4).oneOf![0]
    expect(arrBlocksDefault).toStrictEqual({ $ref: '#/$defs/MyBlock' })

    // With forceInlineBlocks: blocks field is inlined, no $ref
    const { jsonSchema: schemaInline } = configToJSONSchema(sanitizedConfig, 'text', undefined, {
      forceInlineBlocks: true,
    })
    const arrItemsInline = schemaInline.$defs!.test.properties!.arr.items as JSONSchema4
    const arrBlocksInline = (arrItemsInline.properties!.blocks.items as JSONSchema4).oneOf![0]
    expect(arrBlocksInline).not.toHaveProperty('$ref')
    expect(arrBlocksInline.properties?.blockType).toStrictEqual({ const: 'myBlock' })

    const grpBlocksInline = (
      schemaInline.$defs!.test.properties!.grp.properties!.blocks.items as JSONSchema4
    ).oneOf![0]
    expect(grpBlocksInline).not.toHaveProperty('$ref')
    expect(grpBlocksInline.properties?.blockType).toStrictEqual({ const: 'myBlock' })
  })

  it('entityToStandaloneJSONSchema bundles only the definitions an entity references', () => {
    const sharedBlock: Block = {
      slug: 'sharedBlock',
      interfaceName: 'SharedBlock',
      fields: [{ name: 'title', type: 'text' }],
    }

    // @ts-expect-error partial config
    const config: Config = {
      admin: {
        timezones: {
          supportedTimezones: [
            { label: 'UTC', value: 'UTC' },
            { label: 'New York', value: 'America/New_York' },
          ],
        },
      },
      blocks: [sharedBlock],
      collections: [
        {
          slug: 'with-refs',
          fields: [
            { name: 'layout', type: 'blocks', blocks: ['sharedBlock'] },
            { name: 'when', type: 'date', timezone: true },
          ],
          timestamps: false,
          versions: false,
        },
        {
          slug: 'other',
          fields: [{ name: 'title', type: 'text' }],
          timestamps: false,
          versions: false,
        },
      ],
    }

    const sanitizedConfig = sanitizeConfig(config)
    const entity = sanitizedConfig.collections.find(
      (collection) => collection.slug === 'with-refs',
    )!

    const schema = entityToStandaloneJSONSchema({
      config: sanitizedConfig,
      defaultIDType: 'text',
      entity,
    })

    // Has its own $schema, so it resolves on its own.
    expect(schema.$schema).toBe('https://json-schema.org/draft/2020-12/schema')

    // The block reference is resolved inline, so it can't dangle.
    const layoutItems = (schema.properties?.layout as JSONSchema4)?.items as JSONSchema4
    const inlinedBlock = (layoutItems?.oneOf?.[0] ?? {}) as JSONSchema4
    expect(inlinedBlock.properties?.blockType).toStrictEqual({ const: 'sharedBlock' })
    expect(inlinedBlock.properties?.title).toBeDefined()

    // A timezone field pulls in supportedTimezones from the root config.
    expect(schema.$defs?.supportedTimezones).toBeDefined()

    // Doesn't pull in unrelated collections.
    expect(schema.$defs?.other).toBeUndefined()
  })

  it('should transform optional rich text before making the input nullable', () => {
    const content: RichTextField = {
      name: 'content',
      type: 'richText',
      editor: {
        CellComponent: '',
        FieldComponent: '',
        jsonSchema: () => ({ type: 'object', properties: { root: { type: 'string' } } }),
        validate: () => true,
      },
      jsonSchema: [
        ({ jsonSchema }) => {
          jsonSchema.properties!.root = { type: 'string', description: 'Transformed root' }
          return jsonSchema
        },
      ],
    }
    const config = sanitizeConfig({
      collections: [{ slug: 'posts', fields: [content] }],
      typescript: { generateInputTypes: true },
    } as Config)
    const { jsonSchema } = configToJSONSchema(config, 'text')
    const transformed = {
      type: 'object',
      properties: { root: { type: 'string', description: 'Transformed root' } },
    }

    expect(jsonSchema.$defs?.posts?.properties?.content).toStrictEqual(transformed)
    expect(jsonSchema.$defs?.posts_input?.properties?.content).toStrictEqual({
      anyOf: [transformed, { type: 'null' }],
    })
  })

  it.each([
    {
      name: 'oneOf with no matches',
      schema: { oneOf: [{ type: 'object' }, { type: 'string' }] },
      shouldWrap: true,
    },
    {
      name: 'oneOf with one match',
      schema: { oneOf: [{ type: 'object' }, { type: 'null' }] },
      shouldWrap: false,
    },
    {
      name: 'oneOf with two matches',
      schema: { oneOf: [{ type: ['object', 'null'] }, { type: 'null' }] },
      shouldWrap: true,
    },
    {
      name: 'oneOf with an unconstrained branch',
      schema: { oneOf: [{}, { type: 'null' }] },
      shouldWrap: true,
    },
    {
      name: 'oneOf with a constrained nullable type',
      schema: { oneOf: [{ type: ['string', 'null'], enum: ['x'] }, { type: 'null' }] },
      shouldWrap: false,
    },
    {
      name: 'oneOf with an unresolved reference',
      schema: { oneOf: [{ $ref: '#/$defs/Other' }, { type: 'null' }] },
      shouldWrap: true,
    },
    {
      name: 'a false if condition',
      schema: { if: false, else: { type: 'object' } },
      shouldWrap: true,
    },
  ] satisfies { name: string; schema: JSONSchema4; shouldWrap: boolean }[])(
    'should handle null in an optional JSON input with $name',
    ({ schema, shouldWrap }) => {
      const { properties } = fieldsToJSONSchema({
        collectionIDFieldTypes: {},
        fields: [
          {
            name: 'metadata',
            type: 'json',
            jsonSchema: { fileMatch: ['a://b'], schema, uri: 'a://b' },
          },
        ],
        interfaceNameDefinitions: new Map(),
        typeStringDefinitions: new Set(),
        variant: 'input',
      })

      expect(properties.metadata).toStrictEqual(
        shouldWrap ? { anyOf: [schema, { type: 'null' }] } : schema,
      )
    },
  )

  it('should preserve already nullable JSON and rich text schemas', () => {
    const metadata: JSONSchema4 = { anyOf: [{ type: 'object' }, { type: 'null' }] }
    const content: JSONSchema4 = { type: ['object', 'null'] }
    const config = sanitizeConfig({
      collections: [
        {
          slug: 'posts',
          fields: [
            {
              name: 'metadata',
              type: 'json',
              jsonSchema: { fileMatch: ['a://b'], schema: metadata, uri: 'a://b' },
            },
            {
              name: 'content',
              type: 'richText',
              editor: {
                CellComponent: '',
                FieldComponent: '',
                jsonSchema: () => content,
                validate: () => true,
              },
            },
          ],
        },
      ],
      typescript: { generateInputTypes: true },
    } as Config)
    const { jsonSchema } = configToJSONSchema(config, 'text')

    for (const definition of ['posts', 'posts_input']) {
      expect(jsonSchema.$defs?.[definition]?.properties?.metadata).toStrictEqual(metadata)
      expect(jsonSchema.$defs?.[definition]?.properties?.content).toStrictEqual(content)
    }
  })

  it('should reference the shared JsonValue definition for plain json fields', () => {
    // @ts-expect-error partial config
    const config: Config = {
      collections: [{ slug: 'posts', fields: [{ name: 'metadata', type: 'json' }] }],
    }

    const { jsonSchema: schema } = configToJSONSchema(sanitizeConfig(config), 'text')

    // A plain json field is a JSON value — it references the shared recursive
    // definition instead of inlining `type: [...]` (which compiled to
    // `{ [k: string]: unknown }` and broke TanStack Start, fixes #19783).
    expect((schema?.$defs?.posts as JSONSchema4).properties!.metadata).toStrictEqual({
      $ref: '#/$defs/payload.JsonValue',
    })
    expect(schema?.$defs?.['payload.JsonValue']).toStrictEqual({
      title: 'JsonValue',
      anyOf: [
        { type: 'string' },
        { type: 'number' },
        { type: 'boolean' },
        { type: 'null' },
        { type: 'array', items: { $ref: '#/$defs/payload.JsonValue' } },
        { type: 'object', additionalProperties: { $ref: '#/$defs/payload.JsonValue' } },
      ],
    })
  })

  it('should compile json fields to a serialisable JsonValue type, not unknown', async () => {
    // @ts-expect-error partial config
    const config: Config = {
      collections: [
        { slug: 'users', auth: true, fields: [] },
        { slug: 'posts', fields: [{ name: 'metadata', type: 'json' }] },
        { slug: 'media', fields: [], upload: true },
      ],
    }

    const sanitizedConfig = sanitizeConfig(config)
    const { jsonSchema: schema } = configToJSONSchema(sanitizedConfig, 'text')
    const compiled = await compile(schema, 'Config', {
      bannerComment: '',
      style: { singleQuote: true },
      unreachableDefinitions: true,
      cwd: process.cwd(),
    })

    // The generated types must not type JSON fields as `unknown`: TanStack
    // Start's createServerFn serialisability check rejects it (fixes #19783).
    // That includes the auth document: session metadata is an object-or-null
    // of JSON values, and posts carry populated createdBy/updatedBy users.
    const postInterface = compiled.slice(compiled.indexOf('export interface Post {'))
    const userInterface = compiled.slice(compiled.indexOf('export interface User {'))
    expect(compiled).toContain('JsonValue')
    expect(postInterface).toMatch(/metadata\?: JsonValue/)
    expect(compiled).toMatch(/encoding\?: \{\s*\[k: string\]: JsonValue;?\s*\}/)
    expect(postInterface.slice(0, postInterface.indexOf('\n}'))).not.toContain('unknown')
    expect(postInterface).toMatch(/createdBy\?: \{[^}]*value: string \| User/)
    expect(postInterface).toMatch(/updatedBy\?: \{[^}]*value: string \| User/)
    expect(userInterface.slice(0, userInterface.indexOf('\n}'))).not.toContain('unknown')
    expect(userInterface).toMatch(/metadata\?: \{\s*\[k: string\]: JsonValue;?\s*\} \| null/)

    const sessions = (schema.$defs?.users as JSONSchema4).properties!.sessions as JSONSchema4
    expect(sessions.items!.properties!.metadata).toStrictEqual({
      type: ['object', 'null'],
      additionalProperties: { $ref: '#/$defs/payload.JsonValue' },
    })

    // Type generation must not rewrite the field's own schema: runtime
    // validation still checks session metadata against it as written.
    const users = sanitizedConfig.collections.find((collection) => collection.slug === 'users')!
    const sessionsField = users.flattenedFields.find((field) => field.name === 'sessions')!
    const metadataField =
      'flattenedFields' in sessionsField
        ? sessionsField.flattenedFields.find((field) => field.name === 'metadata')
        : undefined
    expect(
      metadataField && 'jsonSchema' in metadataField ? metadataField.jsonSchema?.schema : undefined,
    ).toStrictEqual({ type: ['object', 'null'], additionalProperties: true })
  })

  it('should bundle JsonValue into the standalone schema for a json field', () => {
    // @ts-expect-error partial config
    const config: Config = {
      collections: [{ slug: 'posts', fields: [{ name: 'metadata', type: 'json' }] }],
    }

    const sanitizedConfig = sanitizeConfig(config)
    const entity = sanitizedConfig.collections.find((collection) => collection.slug === 'posts')!

    const schema = entityToStandaloneJSONSchema({
      config: sanitizedConfig,
      defaultIDType: 'text',
      entity,
    })

    // The standalone schema must resolve its own `$ref`s: a dangling
    // `#/$defs/payload.JsonValue` would break consumers of the standalone schema.
    expect(schema.$defs?.['payload.JsonValue']).toBeDefined()
  })

  it('should keep a user interfaceName of JsonValue separate from the shared JSON definition', async () => {
    // @ts-expect-error partial config
    const config: Config = {
      collections: [
        {
          slug: 'posts',
          fields: [
            { name: 'metadata', type: 'json' },
            {
              name: 'customJson',
              type: 'group',
              interfaceName: 'JsonValue',
              fields: [{ name: 'title', type: 'text' }],
            },
          ],
        },
      ],
    }

    const { jsonSchema: schema } = configToJSONSchema(sanitizeConfig(config), 'text')

    // The shared JSON union lives under a reserved `$defs` key, so a group with
    // `interfaceName: 'JsonValue'` cannot replace it (and the shared definition
    // cannot replace the user group). The group keeps the name, so the shared
    // definition takes the next title instead of relying on the compiler to
    // rename one of them (a raw `JsonValue1` declaration would then collide).
    expect(schema?.$defs?.['payload.JsonValue']).toStrictEqual({
      title: 'PayloadJsonValue',
      anyOf: [
        { type: 'string' },
        { type: 'number' },
        { type: 'boolean' },
        { type: 'null' },
        { type: 'array', items: { $ref: '#/$defs/payload.JsonValue' } },
        { type: 'object', additionalProperties: { $ref: '#/$defs/payload.JsonValue' } },
      ],
    })
    expect((schema?.$defs?.posts as JSONSchema4).properties!.metadata).toStrictEqual({
      $ref: '#/$defs/payload.JsonValue',
    })
    // The user group keeps its own definition and reference.
    expect((schema?.$defs?.posts as JSONSchema4).properties!.customJson).toStrictEqual({
      $ref: '#/$defs/JsonValue',
    })
    expect((schema?.$defs?.JsonValue as JSONSchema4).properties!.title).toStrictEqual({
      type: ['string', 'null'],
    })

    const compiled = await compile(schema, 'Config', {
      bannerComment: '',
      style: { singleQuote: true },
      unreachableDefinitions: true,
      cwd: process.cwd(),
    })

    expect(compiled).toMatch(/metadata\?: PayloadJsonValue;/)
    expect(compiled).toMatch(/customJson\?: JsonValue;/)
    expect(compiled).not.toMatch(/JsonValue1/)
  })

  it('should keep a user JsonValue interface in the standalone schema', () => {
    // @ts-expect-error partial config
    const config: Config = {
      collections: [
        {
          slug: 'posts',
          fields: [
            { name: 'metadata', type: 'json' },
            {
              name: 'customJson',
              type: 'group',
              interfaceName: 'JsonValue',
              fields: [{ name: 'title', type: 'text' }],
            },
          ],
        },
      ],
    }

    const sanitizedConfig = sanitizeConfig(config)
    const entity = sanitizedConfig.collections.find((collection) => collection.slug === 'posts')!

    const schema = entityToStandaloneJSONSchema({
      config: sanitizedConfig,
      defaultIDType: 'text',
      entity,
    })

    // The shared definition must not overwrite the user group (and vice versa),
    // and it takes a different title so the two compile to distinct names.
    expect(schema.$defs?.['payload.JsonValue']?.title).toBe('PayloadJsonValue')
    expect((schema.$defs?.JsonValue as JSONSchema4).properties!.title).toStrictEqual({
      type: ['string', 'null'],
    })
  })

  it('should not redeclare JsonValue when raw TypeScript already declares it', async () => {
    // @ts-expect-error partial config
    const config: Config = {
      collections: [
        {
          slug: 'posts',
          fields: [
            { name: 'metadata', type: 'json' },
            {
              name: 'content',
              type: 'richText',
              editor: () => ({
                CellComponent: '',
                FieldComponent: '',
                jsonSchema: ({ typeStringDefinitions }) => {
                  typeStringDefinitions.add('export type JsonValue = { editor: true }')
                  return { type: 'object' }
                },
                validate: () => true,
              }),
            },
          ],
        },
      ],
    }

    const { jsonSchema: schema, typeStringDefinitions } = configToJSONSchema(
      sanitizeConfig(config),
      'text',
    )
    const compiled = await compile(schema, 'Config', {
      bannerComment: '',
      style: { singleQuote: true },
      unreachableDefinitions: true,
      cwd: process.cwd(),
    })

    // The editor's raw declaration is appended verbatim, so the shared
    // definition must take a different title or the file declares JsonValue twice.
    expect([...typeStringDefinitions]).toContain('export type JsonValue = { editor: true }')
    expect(schema.$defs?.['payload.JsonValue']?.title).not.toBe('JsonValue')
    expect(compiled).not.toMatch(/export (?:interface|type) JsonValue\b/)
    expect(compiled).toMatch(/metadata\?: PayloadJsonValue;/)
  })

  it('should not collide with a raw JsonValue1 when nothing owns JsonValue', async () => {
    // @ts-expect-error partial config
    const config: Config = {
      collections: [
        {
          slug: 'posts',
          fields: [
            { name: 'metadata', type: 'json' },
            {
              name: 'content',
              type: 'richText',
              editor: () => ({
                CellComponent: '',
                FieldComponent: '',
                jsonSchema: ({ typeStringDefinitions }) => {
                  typeStringDefinitions.add('export type JsonValue1 = { editor: true }')
                  return { type: 'object' }
                },
                validate: () => true,
              }),
            },
          ],
        },
      ],
    }

    const { jsonSchema: schema, typeStringDefinitions } = configToJSONSchema(
      sanitizeConfig(config),
      'text',
    )
    const compiled = await compile(schema, 'Config', {
      bannerComment: '',
      style: { singleQuote: true },
      unreachableDefinitions: true,
      cwd: process.cwd(),
    })

    // Nothing owns JsonValue, but the compiler names a described alias
    // JsonValue1, so keeping the plain title would duplicate the raw
    // declaration appended after compilation.
    expect([...typeStringDefinitions]).toContain('export type JsonValue1 = { editor: true }')
    expect(schema.$defs?.['payload.JsonValue']?.title).toBe('PayloadJsonValue')
    expect(compiled).toMatch(/metadata\?: PayloadJsonValue;/)
    expect(compiled).not.toMatch(/JsonValue1/)
  })

  it('should give each generated schema its own copy of the JsonValue definition', () => {
    // @ts-expect-error partial config
    const config: Config = {
      collections: [{ slug: 'posts', fields: [{ name: 'metadata', type: 'json' }] }],
    }
    const sanitizedConfig = sanitizeConfig(config)
    const entity = sanitizedConfig.collections.find((collection) => collection.slug === 'posts')!

    const first = configToJSONSchema(sanitizedConfig, 'text').jsonSchema
    first.$defs!['payload.JsonValue']!.anyOf!.push({ type: 'object' })

    const standalone = entityToStandaloneJSONSchema({
      config: sanitizedConfig,
      defaultIDType: 'text',
      entity,
    })
    expect(standalone.$defs?.['payload.JsonValue']?.anyOf).toHaveLength(6)

    standalone.$defs!['payload.JsonValue']!.anyOf!.push({ type: 'object' })
    const second = configToJSONSchema(sanitizedConfig, 'text').jsonSchema
    expect(second.$defs?.['payload.JsonValue']?.anyOf).toHaveLength(6)
  })

  it('throws when a definition claims the reserved payload.JsonValue key', () => {
    // @ts-expect-error partial config
    const groupConfig: Config = {
      collections: [
        {
          slug: 'posts',
          fields: [
            { name: 'metadata', type: 'json' },
            {
              name: 'seo',
              type: 'group',
              interfaceName: 'payload.JsonValue',
              fields: [{ name: 'title', type: 'text' }],
            },
          ],
        },
      ],
    }
    const sanitizedGroupConfig = sanitizeConfig(groupConfig)
    expect(() => configToJSONSchema(sanitizedGroupConfig, 'text')).toThrow('payload.JsonValue')

    // Standalone generation must not overwrite the group with the shared
    // definition either.
    expect(() =>
      entityToStandaloneJSONSchema({
        config: sanitizedGroupConfig,
        defaultIDType: 'text',
        entity: sanitizedGroupConfig.collections[0]!,
      }),
    ).toThrow('payload.JsonValue')

    // @ts-expect-error partial config
    const taskConfig: Config = {
      collections: [{ slug: 'posts', fields: [{ name: 'metadata', type: 'json' }] }],
      jobs: {
        tasks: [
          {
            slug: 'sendEmail',
            handler: () => ({ output: {} }),
            inputSchema: [],
            interfaceName: 'payload.JsonValue',
          },
        ],
      },
    }
    expect(() => configToJSONSchema(sanitizeConfig(taskConfig), 'text')).toThrow(
      'payload.JsonValue',
    )
  })

  it('should keep _transforms open to custom keys in the standalone input schema', () => {
    // @ts-expect-error partial config
    const config: Config = {
      collections: [{ slug: 'media', fields: [], upload: true }],
    }
    const sanitizedConfig = sanitizeConfig(config)
    const entity = sanitizedConfig.collections.find((collection) => collection.slug === 'media')!

    const schema = entityToStandaloneJSONSchema({
      config: sanitizedConfig,
      defaultIDType: 'text',
      entity,
      schemaPurpose: 'validation',
      variant: 'input',
    })

    // The allOf split exists for the generated TypeScript type. As JSON Schema
    // it would reject transformer-owned keys the upload subsystem permits, so
    // the input schema gets the original open object instead.
    const transforms = schema.$defs?.UploadTransformsInput as JSONSchema4
    const objectBranch = (transforms.anyOf as JSONSchema4[])[0]!
    expect(objectBranch.allOf).toBeUndefined()
    expect(objectBranch.additionalProperties).toBe(true)
    expect(objectBranch.properties?.clip).toBeDefined()
  })

  it('should keep a transformer-declared intersection in the standalone input schema', () => {
    const declared = {
      allOf: [
        {
          type: 'object',
          properties: { label: { type: 'string' } },
          additionalProperties: false,
        },
        { type: 'object', additionalProperties: true },
      ],
    }
    // @ts-expect-error partial config
    const config: Config = {
      collections: [{ slug: 'media', fields: [], upload: true }],
      upload: {
        transformers: [
          {
            slug: 'test-transformer',
            mimeTypes: ['image/*'],
            transformDefinitions: [{ key: 'custom', schema: declared }],
          },
        ],
      },
    }
    const sanitizedConfig = sanitizeConfig(config)
    const entity = sanitizedConfig.collections.find((collection) => collection.slug === 'media')!

    for (const schemaPurpose of ['discovery', 'validation'] as const) {
      const schema = entityToStandaloneJSONSchema({
        config: sanitizedConfig,
        defaultIDType: 'text',
        entity,
        schemaPurpose,
        variant: 'input',
      })

      // The closed branch is the transformer's own constraint, not Payload's
      // type-generation split, so it must not be merged open.
      const transforms = schema.$defs?.UploadTransformsInput as JSONSchema4
      const objectBranch = (transforms.anyOf as JSONSchema4[])[0]!
      expect(objectBranch.properties?.custom).toStrictEqual(declared)
    }
  })

  it('should keep a user _transforms schema that only shares the upload names', () => {
    // @ts-expect-error partial config
    const config: Config = {
      collections: [
        {
          slug: 'posts',
          fields: [
            {
              name: '_transforms',
              type: 'json',
              required: true,
              interfaceName: 'UploadTransforms',
              jsonSchema: {
                fileMatch: ['app://transforms'],
                schema: { type: 'string' },
                uri: 'app://transforms',
              },
            },
          ],
        },
      ],
    }
    const sanitizedConfig = sanitizeConfig(config)
    const entity = sanitizedConfig.collections.find((collection) => collection.slug === 'posts')!

    for (const schemaPurpose of ['discovery', 'validation'] as const) {
      const schema = entityToStandaloneJSONSchema({
        config: sanitizedConfig,
        defaultIDType: 'text',
        entity,
        schemaPurpose,
        variant: 'input',
      })

      // A non-upload field is not Payload's generated upload field, so its
      // configured schema stands instead of the upload object-or-null schema.
      expect(schema.$defs?.UploadTransformsInput).toStrictEqual({ type: 'string' })
    }

    // Same for an explicit override of the upload field's schema, however it
    // reached the generator: only Payload's own generated schema is replaced.
    const definitions = new Map<string, JSONSchema4>()
    fieldsToJSONSchema({
      collectionIDFieldTypes: {},
      config: sanitizedConfig,
      fields: [
        {
          name: '_transforms',
          type: 'json',
          required: true,
          interfaceName: 'UploadTransforms',
          jsonSchema: {
            fileMatch: ['payload://upload-transforms'],
            schema: { type: 'string' },
            uri: 'payload://upload-transforms',
          },
        },
      ],
      interfaceNameDefinitions: definitions,
      schemaPurpose: 'validation',
      typeStringDefinitions: new Set(),
      variant: 'input',
    })
    expect(definitions.get('UploadTransformsInput')).toStrictEqual({ type: 'string' })
  })

  it.each([
    '  export type JsonValue = { editor: true }',
    'export declare interface JsonValue { editor: true }',
    'type JsonValue = { editor: true }',
    'declare type JsonValue = { editor: true }',
    'enum JsonValue { Editor }',
    'class JsonValue {}',
    'export abstract class JsonValue {}',
    'export const enum JsonValue { Editor }',
    'export default interface JsonValue { editor: true }',
  ])(
    'should not redeclare JsonValue when raw TypeScript declares it as %s',
    async (rawDeclaration) => {
      // @ts-expect-error partial config
      const config: Config = {
        collections: [
          {
            slug: 'posts',
            fields: [
              { name: 'metadata', type: 'json' },
              {
                name: 'content',
                type: 'richText',
                editor: () => ({
                  CellComponent: '',
                  FieldComponent: '',
                  jsonSchema: ({ typeStringDefinitions }) => {
                    typeStringDefinitions.add(rawDeclaration)
                    return { type: 'object' }
                  },
                  validate: () => true,
                }),
              },
            ],
          },
        ],
      }

      const { jsonSchema: schema } = configToJSONSchema(sanitizeConfig(config), 'text')
      const compiled = await compile(schema, 'Config', {
        bannerComment: '',
        style: { singleQuote: true },
        unreachableDefinitions: true,
        cwd: process.cwd(),
      })

      expect(schema.$defs?.['payload.JsonValue']?.title).toBe('PayloadJsonValue')
      expect(compiled).not.toMatch(/export (?:declare )?(?:interface|type) JsonValue\b/)
      expect(compiled).toMatch(/metadata\?: PayloadJsonValue;/)
    },
  )

  it('should not collide with a raw JsonValue1 when a group owns JsonValue', async () => {
    // @ts-expect-error partial config
    const config: Config = {
      collections: [
        {
          slug: 'posts',
          fields: [
            { name: 'metadata', type: 'json' },
            {
              name: 'customJson',
              type: 'group',
              interfaceName: 'JsonValue',
              fields: [{ name: 'title', type: 'text' }],
            },
            {
              name: 'content',
              type: 'richText',
              editor: () => ({
                CellComponent: '',
                FieldComponent: '',
                jsonSchema: ({ typeStringDefinitions }) => {
                  typeStringDefinitions.add('export type JsonValue1 = { editor: true }')
                  return { type: 'object' }
                },
                validate: () => true,
              }),
            },
          ],
        },
      ],
    }

    const { jsonSchema: schema } = configToJSONSchema(sanitizeConfig(config), 'text')
    const compiled = await compile(schema, 'Config', {
      bannerComment: '',
      style: { singleQuote: true },
      unreachableDefinitions: true,
      cwd: process.cwd(),
    })

    // The group owns JsonValue and the raw declaration owns JsonValue1, so the
    // shared definition must not take either name (the compiler would rename
    // it to JsonValue1 and duplicate the raw declaration).
    expect(schema.$defs?.['payload.JsonValue']?.title).toBe('PayloadJsonValue')
    expect(compiled).toMatch(/metadata\?: PayloadJsonValue;/)
    expect(compiled).toMatch(/customJson\?: JsonValue;/)
    expect(compiled).not.toMatch(/JsonValue1/)
  })

  it('should not collide with a raw JsonValue1 when an inline schema owns JsonValue', async () => {
    // @ts-expect-error partial config
    const config: Config = {
      collections: [
        {
          slug: 'posts',
          fields: [
            { name: 'metadata', type: 'json' },
            {
              name: 'customJson',
              type: 'json',
              jsonSchema: {
                fileMatch: ['custom.json'],
                schema: { title: 'JsonValue', type: 'object' },
                uri: 'custom.json',
              },
            },
            {
              name: 'content',
              type: 'richText',
              editor: () => ({
                CellComponent: '',
                FieldComponent: '',
                jsonSchema: ({ typeStringDefinitions }) => {
                  typeStringDefinitions.add('export type JsonValue1 = { editor: true }')
                  return { type: 'object' }
                },
                validate: () => true,
              }),
            },
          ],
        },
      ],
    }

    const { jsonSchema: schema } = configToJSONSchema(sanitizeConfig(config), 'text')
    const compiled = await compile(schema, 'Config', {
      bannerComment: '',
      style: { singleQuote: true },
      unreachableDefinitions: true,
      cwd: process.cwd(),
    })

    // The inline schema owns JsonValue and the raw declaration owns
    // JsonValue1, so the shared definition must not take either name (the
    // compiler would rename it to JsonValue1 and duplicate the raw one).
    expect(schema.$defs?.['payload.JsonValue']?.title).toBe('PayloadJsonValue')
    expect(compiled).toMatch(/metadata\?: PayloadJsonValue;/)
    expect(compiled).toMatch(/customJson\?: JsonValue;/)
    expect(compiled).not.toMatch(/JsonValue1/)
  })

  it('should retitle JsonValue away from raw names in entityToJSONSchema', () => {
    // @ts-expect-error partial config
    const config: Config = {
      collections: [
        {
          slug: 'posts',
          fields: [
            { name: 'metadata', type: 'json' },
            {
              name: 'customJson',
              type: 'group',
              interfaceName: 'PayloadJsonValue',
              fields: [{ name: 'title', type: 'text' }],
            },
            {
              name: 'content',
              type: 'richText',
              editor: () => ({
                CellComponent: '',
                FieldComponent: '',
                jsonSchema: ({ typeStringDefinitions }) => {
                  typeStringDefinitions.add('export type JsonValue = { editor: true }')
                  return { type: 'object' }
                },
                validate: () => true,
              }),
            },
          ],
        },
      ],
    }
    const sanitizedConfig = sanitizeConfig(config)
    const definitions = new Map<string, JSONSchema4>()
    const typeStringDefinitions = new Set<string>()
    entityToJSONSchema(
      sanitizedConfig,
      sanitizedConfig.collections[0]!,
      definitions,
      'text',
      typeStringDefinitions,
    )

    // Direct consumers append the raw declaration themselves, so the shared
    // definition must avoid both it and the group's PayloadJsonValue.
    expect([...typeStringDefinitions]).toContain('export type JsonValue = { editor: true }')
    expect(definitions.get('payload.JsonValue')?.title).toBe('PayloadJsonValue1')
  })

  it('should reserve the compiler-normalized form of an inline schema title', async () => {
    // @ts-expect-error partial config
    const config: Config = {
      collections: [
        {
          slug: 'posts',
          fields: [
            { name: 'metadata', type: 'json' },
            {
              name: 'customJson',
              type: 'json',
              jsonSchema: {
                fileMatch: ['custom.json'],
                schema: { title: 'json-value', type: 'object' },
                uri: 'custom.json',
              },
            },
            {
              name: 'content',
              type: 'richText',
              editor: () => ({
                CellComponent: '',
                FieldComponent: '',
                jsonSchema: ({ typeStringDefinitions }) => {
                  typeStringDefinitions.add('export type JsonValue1 = { editor: true }')
                  return { type: 'object' }
                },
                validate: () => true,
              }),
            },
          ],
        },
      ],
    }

    const { jsonSchema: schema } = configToJSONSchema(sanitizeConfig(config), 'text')
    const compiled = await compile(schema, 'Config', {
      bannerComment: '',
      style: { singleQuote: true },
      unreachableDefinitions: true,
      cwd: process.cwd(),
    })

    // The compiler names `json-value` as JsonValue, so the shared definition
    // must not take that name either. The configured title stays as written.
    expect(((schema.$defs?.posts as JSONSchema4).properties!.customJson as JSONSchema4).title).toBe(
      'json-value',
    )
    expect(schema.$defs?.['payload.JsonValue']?.title).toBe('PayloadJsonValue')
    expect(compiled).toMatch(/metadata\?: PayloadJsonValue;/)
    expect(compiled).toMatch(/customJson\?: JsonValue;/)
    expect(compiled).not.toMatch(/JsonValue1/)
  })

  it('should collect titles from keyword-named entries inside schema maps', async () => {
    // @ts-expect-error partial config
    const config: Config = {
      collections: [
        {
          slug: 'posts',
          fields: [
            { name: 'metadata', type: 'json' },
            {
              name: 'customJson',
              type: 'json',
              jsonSchema: {
                fileMatch: ['custom.json'],
                schema: {
                  type: 'object',
                  properties: {
                    enum: { title: 'JsonValue', type: 'object' },
                  },
                },
                uri: 'custom.json',
              },
            },
            {
              name: 'content',
              type: 'richText',
              editor: () => ({
                CellComponent: '',
                FieldComponent: '',
                jsonSchema: ({ typeStringDefinitions }) => {
                  typeStringDefinitions.add('export type JsonValue1 = { editor: true }')
                  return { type: 'object' }
                },
                validate: () => true,
              }),
            },
          ],
        },
      ],
    }

    const { jsonSchema: schema } = configToJSONSchema(sanitizeConfig(config), 'text')
    const compiled = await compile(schema, 'Config', {
      bannerComment: '',
      style: { singleQuote: true },
      unreachableDefinitions: true,
      cwd: process.cwd(),
    })

    // `enum` here is a property name, not the keyword, so its title counts.
    expect(schema.$defs?.['payload.JsonValue']?.title).toBe('PayloadJsonValue')
    expect(compiled).toMatch(/metadata\?: PayloadJsonValue;/)
    expect(compiled).not.toMatch(/JsonValue1/)
  })

  it('should register JsonValue in the definitions map for fragment assembly', () => {
    const fieldDefinitions = new Map<string, JSONSchema4>()
    const { properties } = fieldsToJSONSchema({
      collectionIDFieldTypes: {},
      fields: [{ name: 'metadata', type: 'json' }],
      interfaceNameDefinitions: fieldDefinitions,
      typeStringDefinitions: new Set(),
    })

    expect(properties.metadata).toStrictEqual({ $ref: '#/$defs/payload.JsonValue' })
    expect(fieldDefinitions.get('payload.JsonValue')?.title).toBe('JsonValue')

    // @ts-expect-error partial config
    const config: Config = {
      collections: [
        { slug: 'users', auth: true, fields: [] },
        { slug: 'media', fields: [], upload: true },
      ],
    }
    const sanitizedConfig = sanitizeConfig(config)

    for (const slug of ['users', 'media']) {
      const definitions = new Map<string, JSONSchema4>()
      const entity = sanitizedConfig.collections.find((collection) => collection.slug === slug)!
      entityToJSONSchema(sanitizedConfig, entity, definitions, 'text', new Set())

      // Session metadata and _transforms reference the shared definition too,
      // so assembling the entity with its definitions must resolve it.
      expect(definitions.get('payload.JsonValue')?.title).toBe('JsonValue')
    }
  })
})
