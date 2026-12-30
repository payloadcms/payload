import type { JSONSchema4 } from 'json-schema'
import { compile } from 'json-schema-to-typescript'
import { describe, it, expect } from 'vitest'

import type { Config } from '../config/types.js'
import type { Block, BlocksField, JSONField, RichTextField } from '../fields/config/types.js'

import { sanitizeConfig } from '../config/sanitize.js'
import {
  configToJSONSchema,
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

  describe('localized array and block row id descriptions', () => {
    const localization = {
      defaultLocale: 'en',
      locales: ['en', 'es'],
    }

    it('describes per-locale row ids on localized arrays and blocks in discovery input schemas only', () => {
      // @ts-expect-error partial config
      const config = sanitizeConfig({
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
        typescript: { generateInputTypes: true },
      } as Config)

      const entity = config.collections[0]!

      const discoverySchema = entityToStandaloneJSONSchema({
        config,
        defaultIDType: 'text',
        entity,
        schemaPurpose: 'discovery',
        variant: 'input',
      })

      expect(discoverySchema.properties?.id?.description).toBeUndefined()
      expect(
        (discoverySchema.properties?.localizedItems?.items as JSONSchema4)?.properties?.id
          ?.description,
      ).toContain('Row IDs belong to one locale.')
      expect(
        (discoverySchema.properties?.sharedItems?.items as JSONSchema4)?.properties?.id
          ?.description,
      ).toBeUndefined()

      const localizedBlock = (
        (discoverySchema.properties?.localizedLayout?.items as JSONSchema4)?.oneOf as JSONSchema4[]
      )[0]!
      const sharedBlock = (
        (discoverySchema.properties?.sharedLayout?.items as JSONSchema4)?.oneOf as JSONSchema4[]
      )[0]!

      expect(localizedBlock.properties?.id?.description).toContain('Row IDs belong to one locale.')
      expect(sharedBlock.properties?.id?.description).toBeUndefined()

      // Validation and output schemas should not receive discovery descriptions.
      const validationSchema = entityToStandaloneJSONSchema({
        config,
        defaultIDType: 'text',
        entity,
        schemaPurpose: 'validation',
        variant: 'input',
      })
      expect(
        (validationSchema.properties?.localizedItems?.items as JSONSchema4)?.properties?.id
          ?.description,
      ).toBeUndefined()

      const { jsonSchema: fullSchema } = configToJSONSchema(config, 'text')
      for (const defName of ['pages', 'pages_input']) {
        expect(
          (fullSchema.$defs?.[defName]?.properties?.localizedItems?.items as JSONSchema4)
            ?.properties?.id?.description,
        ).toBeUndefined()
      }
    })

    it('propagates localized context through groups, named tabs, and nested arrays/blocks', () => {
      // @ts-expect-error partial config
      const config = sanitizeConfig({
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
      } as Config)

      const discoverySchema = entityToStandaloneJSONSchema({
        config,
        defaultIDType: 'text',
        entity: config.collections[0]!,
        schemaPurpose: 'discovery',
        variant: 'input',
      })

      expect(
        (discoverySchema.properties?.localizedGroup?.properties?.nestedItems?.items as JSONSchema4)
          ?.properties?.id?.description,
      ).toContain('Row IDs belong to one locale.')

      const tabBlock = (
        (discoverySchema.properties?.localizedTab?.properties?.tabBlocks?.items as JSONSchema4)
          ?.oneOf as JSONSchema4[]
      )[0]!
      expect(tabBlock.properties?.id?.description).toContain('Row IDs belong to one locale.')

      const sharedOuterItems = discoverySchema.properties?.sharedOuter?.items as JSONSchema4
      expect(sharedOuterItems.properties?.id?.description).toBeUndefined()
      expect(
        (sharedOuterItems.properties?.localizedInner?.items as JSONSchema4)?.properties?.id
          ?.description,
      ).toContain('Row IDs belong to one locale.')

      const localizedOuterItems = discoverySchema.properties?.localizedOuter?.items as JSONSchema4
      expect(localizedOuterItems.properties?.id?.description).toContain(
        'Row IDs belong to one locale.',
      )
      expect(
        (localizedOuterItems.properties?.inheritedInner?.items as JSONSchema4)?.properties?.id
          ?.description,
      ).toContain('Row IDs belong to one locale.')
    })

    it('keeps localized and non-localized arrays distinct when they share an interfaceName', () => {
      // @ts-expect-error partial config
      const config = sanitizeConfig({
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
      } as Config)

      const discoverySchema = entityToStandaloneJSONSchema({
        config,
        defaultIDType: 'text',
        entity: config.collections[0]!,
        schemaPurpose: 'discovery',
        variant: 'input',
      })

      const resolveSchema = (node: JSONSchema4 | undefined): JSONSchema4 | undefined => {
        if (node?.$ref?.startsWith('#/$defs/')) {
          return discoverySchema.$defs?.[node.$ref.slice('#/$defs/'.length)] as
            | JSONSchema4
            | undefined
        }
        return node
      }

      const sharedNav = resolveSchema(discoverySchema.properties?.sharedNav)
      const localizedNav = resolveSchema(discoverySchema.properties?.localizedNav)

      expect((sharedNav?.items as JSONSchema4)?.properties?.id?.description).toBeUndefined()
      expect((localizedNav?.items as JSONSchema4)?.properties?.id?.description).toContain(
        'Row IDs belong to one locale.',
      )
    })

    it('handles nested named interfaces when localized differs on only one parent group', () => {
      for (const localizedFirst of [false, true]) {
        const groups = [
          {
            name: 'firstNav',
            type: 'group' as const,
            interfaceName: 'Nav',
            localized: localizedFirst,
            fields: [
              {
                name: 'links',
                type: 'array' as const,
                interfaceName: 'Links',
                fields: [{ name: 'label', type: 'text' as const }],
              },
            ],
          },
          {
            name: 'secondNav',
            type: 'group' as const,
            interfaceName: 'Nav',
            localized: !localizedFirst,
            fields: [
              {
                name: 'links',
                type: 'array' as const,
                interfaceName: 'Links',
                fields: [{ name: 'label', type: 'text' as const }],
              },
            ],
          },
        ]

        // @ts-expect-error partial config
        const config = sanitizeConfig({
          collections: [{ slug: 'pages', fields: groups }],
          localization,
        } as Config)

        const discoverySchema = entityToStandaloneJSONSchema({
          config,
          defaultIDType: 'text',
          entity: config.collections[0]!,
          schemaPurpose: 'discovery',
          variant: 'input',
        })

        const resolveSchema = (node: JSONSchema4 | undefined): JSONSchema4 | undefined => {
          if (node?.$ref?.startsWith('#/$defs/')) {
            return discoverySchema.$defs?.[node.$ref.slice('#/$defs/'.length)] as
              | JSONSchema4
              | undefined
          }
          return node
        }

        const firstLinks = resolveSchema(
          resolveSchema(discoverySchema.properties?.firstNav)?.properties?.links,
        )
        const secondLinks = resolveSchema(
          resolveSchema(discoverySchema.properties?.secondNav)?.properties?.links,
        )

        const localizedLinks = localizedFirst ? firstLinks : secondLinks
        const sharedLinks = localizedFirst ? secondLinks : firstLinks

        expect((sharedLinks?.items as JSONSchema4)?.properties?.id?.description).toBeUndefined()
        expect((localizedLinks?.items as JSONSchema4)?.properties?.id?.description).toContain(
          'Row IDs belong to one locale.',
        )
      }
    })

    it('still throws when nested named interfaces have genuinely different shapes', () => {
      // @ts-expect-error partial config
      const config = sanitizeConfig({
        collections: [
          {
            slug: 'pages',
            fields: [
              {
                name: 'firstNav',
                type: 'group',
                interfaceName: 'Nav',
                fields: [
                  {
                    name: 'links',
                    type: 'array',
                    interfaceName: 'Links',
                    fields: [{ name: 'label', type: 'text' }],
                  },
                ],
              },
              {
                name: 'secondNav',
                type: 'group',
                interfaceName: 'Nav',
                localized: true,
                fields: [
                  {
                    name: 'links',
                    type: 'array',
                    interfaceName: 'Links',
                    fields: [{ name: 'label', type: 'number' }],
                  },
                ],
              },
            ],
          },
        ],
        localization,
      } as Config)

      expect(() =>
        entityToStandaloneJSONSchema({
          config,
          defaultIDType: 'text',
          entity: config.collections[0]!,
          schemaPurpose: 'discovery',
          variant: 'input',
        }),
      ).toThrow(/interfaceName "Links"/)
    })

    it('does not add row id descriptions when localization is disabled', () => {
      // @ts-expect-error partial config
      const config = sanitizeConfig({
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
      } as Config)

      const discoverySchema = entityToStandaloneJSONSchema({
        config,
        defaultIDType: 'text',
        entity: config.collections[0]!,
        schemaPurpose: 'discovery',
        variant: 'input',
      })

      expect(
        (discoverySchema.properties?.items?.items as JSONSchema4)?.properties?.id?.description,
      ).toBeUndefined()
    })

    it('preserves a custom id field description inside a localized array', () => {
      // @ts-expect-error partial config
      const config = sanitizeConfig({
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
      } as Config)

      const discoverySchema = entityToStandaloneJSONSchema({
        config,
        defaultIDType: 'text',
        entity: config.collections[0]!,
        schemaPurpose: 'discovery',
        variant: 'input',
      })

      const idDescription = (discoverySchema.properties?.items?.items as JSONSchema4)?.properties
        ?.id?.description
      expect(idDescription).toContain('Custom row identifier.')
      expect(idDescription).toContain('Row IDs belong to one locale.')
    })
  })
})
