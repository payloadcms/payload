import type { JSONSchema4 } from 'json-schema'
import { compile } from 'json-schema-to-typescript'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'

import type { Config } from '../../config/types.js'

import { sanitizeConfig } from '../../config/sanitize.js'
import { configToJSONSchema } from '../../utilities/configToJSONSchema.js'

const builtInKeys = [
  'clip',
  'crop',
  'encoding',
  'flip',
  'focalPoint',
  'metadataPolicy',
  'pageRange',
  'posterFrame',
  'resize',
  'rotate',
]

describe('transformStateSchema', () => {
  it('should generate every built-in key with a description and allow other keys', () => {
    // @ts-expect-error partial config
    const config: Config = { collections: [{ slug: 'media', fields: [], upload: true }] }

    const { jsonSchema } = configToJSONSchema(sanitizeConfig(config), 'text')
    const branches = (jsonSchema.$defs?.UploadTransforms?.anyOf as JSONSchema4[])[0]!
      .allOf as JSONSchema4[]
    const objectSchema = branches[0]!
    const indexSchema = branches[1]!

    expect(Object.keys(objectSchema.properties!).sort()).toEqual(builtInKeys)
    for (const key of builtInKeys) {
      expect(objectSchema.properties![key]!.description).toBeTruthy()
    }
    // Other (transformer-owned) keys are allowed, typed as JSON values so the
    // generated `_transforms` type stays serialisable (fixes #19783). The
    // index signature lives in its own `allOf` branch so the generated type
    // is an intersection: putting it on the same object type as the optional
    // built-in properties made `tsc` report TS2411 for every built-in key,
    // because an optional property's type includes `undefined`, which
    // `JsonValue` excludes.
    expect(objectSchema.additionalProperties).toBe(false)
    expect(indexSchema.additionalProperties).toStrictEqual({
      $ref: '#/$defs/payload.JsonValue',
    })
  })

  it('should type encoding settings as JSON values, not unknown', () => {
    // @ts-expect-error partial config
    const config: Config = { collections: [{ slug: 'media', fields: [], upload: true }] }

    const { jsonSchema } = configToJSONSchema(sanitizeConfig(config), 'text')
    const objectSchema = (
      (jsonSchema.$defs?.UploadTransforms?.anyOf as JSONSchema4[])[0]!.allOf as JSONSchema4[]
    )[0]!
    const encoding = objectSchema.properties!.encoding as JSONSchema4

    // Was `{ type: 'object' }`, which compiled to `{ [k: string]: unknown }`
    // and broke TanStack Start's createServerFn serialisability check (#19783).
    expect(encoding.additionalProperties).toStrictEqual({
      $ref: '#/$defs/payload.JsonValue',
    })
  })

  it('should type untyped custom transform values as JSON values, not unknown', async () => {
    // @ts-expect-error partial config
    const config: Config = {
      collections: [{ slug: 'media', fields: [], upload: true }],
      upload: {
        transformers: [
          {
            slug: 'test-transformer',
            mimeTypes: ['image/*'],
            transformDefinitions: [
              { key: 'custom', schema: { type: 'object' } },
              {
                key: 'nested',
                schema: { type: 'object', properties: { meta: { type: 'object' } } },
              },
            ],
          },
        ],
      },
    }

    const { jsonSchema } = configToJSONSchema(sanitizeConfig(config), 'text')
    const objectSchema = (
      (jsonSchema.$defs?.UploadTransforms?.anyOf as JSONSchema4[])[0]!.allOf as JSONSchema4[]
    )[0]!

    // A custom definition with an untyped object schema compiled to
    // `{ [k: string]: unknown }`, which is not assignable to the `_transforms`
    // `[k: string]: JsonValue` index signature, so the generated
    // `UploadTransforms` interface failed to compile.
    expect((objectSchema.properties!.custom as JSONSchema4).additionalProperties).toStrictEqual({
      $ref: '#/$defs/payload.JsonValue',
    })
    const nestedBranches = (objectSchema.properties!.nested as JSONSchema4).allOf as JSONSchema4[]
    expect((nestedBranches[0]!.properties!.meta as JSONSchema4).additionalProperties).toStrictEqual(
      { $ref: '#/$defs/payload.JsonValue' },
    )
    expect(nestedBranches[1]!.additionalProperties).toStrictEqual({
      $ref: '#/$defs/payload.JsonValue',
    })

    const compiled = await compile(jsonSchema, 'Config', {
      bannerComment: '',
      style: { singleQuote: true },
      unreachableDefinitions: true,
      cwd: process.cwd(),
    })

    expect(compiled).toMatch(/custom\?: \{\s*\[k: string\]: JsonValue;?\s*\}/)
    // The `nested` shape keeps its declared `meta` property, and its
    // open-ended values are JSON values too — an object without an
    // `additionalProperties` rule compiles with a `[k: string]: unknown`
    // index, which would break the `_transforms` index signature. The index
    // signature sits in its own intersection branch: in the same object
    // type as the optional `meta`, it would be TS2411 under strict.
    expect(compiled).toMatch(
      /nested\?: \{\s*meta\?: \{\s*\[k: string\]: JsonValue;?\s*\};?\s*\} & \{\s*\[k: string\]: JsonValue;?\s*\}/,
    )
  })

  it('should preserve boolean schemas, rewrite patternProperties, and map items: true to JsonValue', async () => {
    // @ts-expect-error partial config
    const config: Config = {
      collections: [{ slug: 'media', fields: [], upload: true }],
      upload: {
        transformers: [
          {
            slug: 'test-transformer',
            mimeTypes: ['image/*'],
            transformDefinitions: [
              {
                key: 'blockedCase',
                schema: {
                  type: 'object',
                  properties: { blocked: false },
                  additionalProperties: false,
                },
              },
              {
                key: 'patternCase',
                schema: { type: 'object', patternProperties: { '^x-': { type: 'object' } } },
              },
              {
                key: 'patternOnlyCase',
                schema: { patternProperties: { '^x-': { type: 'object' } } },
              },
              { key: 'itemsTrue', schema: { type: 'array', items: true } },
              { key: 'itemsFalse', schema: { type: 'array', items: false } },
            ],
          },
        ],
      },
    }

    const { jsonSchema } = configToJSONSchema(sanitizeConfig(config), 'text')
    const objectSchema = (
      (jsonSchema.$defs?.UploadTransforms?.anyOf as JSONSchema4[])[0]!.allOf as JSONSchema4[]
    )[0]!
    const props = objectSchema.properties!

    // A `false` property schema prohibits the key at runtime, so the
    // generated schema must keep it: replacing it with a JsonValue
    // reference would let the generated type permit the key.
    expect(((props.blockedCase as JSONSchema4).properties as any)?.blocked).toBe(false)
    // A pattern value such as `{ type: 'object' }` is rewritten like a
    // declared property, so it no longer compiles to an unknown-valued
    // dictionary that is not assignable to JsonValue.
    expect(
      ((props.patternCase as JSONSchema4).patternProperties as any)?.['^x-'].additionalProperties,
    ).toStrictEqual({ $ref: '#/$defs/payload.JsonValue' })
    // The same rewrite must happen when the schema declares only
    // `patternProperties`, with no `type: 'object'` — without it, the
    // unconstrained-schema guard returns the schema with a parent
    // JsonValue reference and never recurses into the pattern values.
    expect(
      ((props.patternOnlyCase as JSONSchema4).patternProperties as any)?.['^x-']
        .additionalProperties,
    ).toStrictEqual({ $ref: '#/$defs/payload.JsonValue' })
    // `items: true` accepts any value, like an omitted `items`, so it maps
    // to JsonValue; `items: false` stays, since it generates `never[]`,
    // which is assignable to the `_transforms` index signature.
    expect((props.itemsTrue as JSONSchema4).items).toStrictEqual({
      $ref: '#/$defs/payload.JsonValue',
    })
    expect((props.itemsFalse as JSONSchema4).items).toBe(false)

    const compiled = await compile(jsonSchema, 'Config', {
      bannerComment: '',
      style: { singleQuote: true },
      unreachableDefinitions: true,
      cwd: process.cwd(),
    })

    expect(compiled).toMatch(/blocked\?: never/)
    expect(compiled).toMatch(/itemsTrue\?: JsonValue\[\]/)
    expect(compiled).toMatch(/itemsFalse\?: never\[\]/)
  })

  it('should normalise nested open objects, typeless arrays, and tuple tails', async () => {
    // @ts-expect-error partial config
    const config: Config = {
      collections: [{ slug: 'media', fields: [], upload: true }],
      upload: {
        transformers: [
          {
            slug: 'test-transformer',
            mimeTypes: ['image/*'],
            transformDefinitions: [
              {
                key: 'nestedOpen',
                schema: { type: 'object', properties: { text: { type: 'string' } } },
              },
              { key: 'arrayNoType', schema: { items: { type: 'object' } } },
              {
                key: 'tupleTail',
                schema: { type: 'array', items: [{ type: 'string' }], additionalItems: {} },
              },
              {
                key: 'tupleTailFalse',
                schema: { type: 'array', items: [{ type: 'string' }], additionalItems: false },
              },
              {
                key: 'tupleTailSchema',
                schema: {
                  type: 'array',
                  items: [{ type: 'string' }],
                  additionalItems: { type: 'object' },
                },
              },
            ],
          },
        ],
      },
    }

    const { jsonSchema } = configToJSONSchema(sanitizeConfig(config), 'text')
    const objectSchema = (
      (jsonSchema.$defs?.UploadTransforms?.anyOf as JSONSchema4[])[0]!.allOf as JSONSchema4[]
    )[0]!
    const props = objectSchema.properties!

    // A nested open object with an optional declared property compiled to
    // `{ text?: string; [k: string]: JsonValue }` in one object type, which
    // is TS2411 under strict (see the allOf split for the outer object).
    const nestedOpen = props.nestedOpen as JSONSchema4
    expect(nestedOpen.allOf).toHaveLength(2)
    // An array schema that omits `type` still generates an array type, so its
    // items are rewritten like a typed array's.
    expect((props.arrayNoType as JSONSchema4).items).toStrictEqual({
      type: 'object',
      additionalProperties: { $ref: '#/$defs/payload.JsonValue' },
    })
    // A tuple's permissive `additionalItems` tail generated `...unknown[]`;
    // it maps to JsonValue, `false` stays, and a schema tail is rewritten.
    expect((props.tupleTail as JSONSchema4).additionalItems).toStrictEqual({
      $ref: '#/$defs/payload.JsonValue',
    })
    expect((props.tupleTailFalse as JSONSchema4).additionalItems).toBe(false)
    expect((props.tupleTailSchema as JSONSchema4).additionalItems).toStrictEqual({
      type: 'object',
      additionalProperties: { $ref: '#/$defs/payload.JsonValue' },
    })

    const compiled = await compile(jsonSchema, 'Config', {
      bannerComment: '',
      style: { singleQuote: true },
      unreachableDefinitions: true,
      cwd: process.cwd(),
    })

    // Every generated value must compile under strict and be assignable to
    // JsonValue — that is the serialisability the index signature promises.
    const source = `${compiled}
type AssertJsonValue<T extends JsonValue> = T
type Transforms = NonNullable<UploadTransforms>
type _nestedOpen = AssertJsonValue<NonNullable<Transforms['nestedOpen']>>
type _arrayNoType = AssertJsonValue<NonNullable<Transforms['arrayNoType']>>
type _tupleTail = AssertJsonValue<NonNullable<Transforms['tupleTail']>>
type _tupleTailFalse = AssertJsonValue<NonNullable<Transforms['tupleTailFalse']>>
type _tupleTailSchema = AssertJsonValue<NonNullable<Transforms['tupleTailSchema']>>
`
    const fileName = 'payload-types.ts'
    const options: ts.CompilerOptions = {
      exactOptionalPropertyTypes: false,
      module: ts.ModuleKind.ESNext,
      moduleResolution: ts.ModuleResolutionKind.Bundler,
      noEmit: true,
      skipLibCheck: true,
      strict: true,
      target: ts.ScriptTarget.ES2022,
    }
    const host = ts.createCompilerHost(options)
    const getSourceFile = host.getSourceFile.bind(host)
    host.getSourceFile = (name, languageVersion, onError, shouldCreateNewSourceFile) =>
      name === fileName
        ? ts.createSourceFile(name, source, languageVersion, true)
        : getSourceFile(name, languageVersion, onError, shouldCreateNewSourceFile)
    host.fileExists = (name) => name === fileName || ts.sys.fileExists(name)
    host.readFile = (name) => (name === fileName ? source : ts.sys.readFile(name))

    const program = ts.createProgram([fileName], options, host)
    const diagnostics = ts
      .getPreEmitDiagnostics(program)
      .map(
        (diagnostic) =>
          `TS${diagnostic.code}: ${ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n')}`,
      )

    expect(diagnostics).toEqual([])
  })

  it('should compile under strict tsc without exactOptionalPropertyTypes (no TS2411)', async () => {
    // @ts-expect-error partial config
    const config: Config = {
      collections: [{ slug: 'media', fields: [], upload: true }],
      upload: {
        transformers: [
          {
            slug: 'test-transformer',
            mimeTypes: ['image/*'],
            transformDefinitions: [
              {
                key: 'watermark',
                schema: {
                  type: 'object',
                  properties: { opacity: { type: 'number' }, text: { type: 'string' } },
                  required: ['text'],
                  additionalProperties: false,
                },
              },
            ],
          },
        ],
      },
    }

    const { jsonSchema } = configToJSONSchema(sanitizeConfig(config), 'text')
    const compiled = await compile(jsonSchema, 'Config', {
      bannerComment: '',
      style: { singleQuote: true },
      unreachableDefinitions: true,
      cwd: process.cwd(),
    })

    // Matching compiler-output strings does not establish that the generated
    // types are valid: with the `JsonValue` index signature on the same
    // object type as the optional built-in properties, `tsc` reported TS2411
    // for every built-in key under `strict` (an optional property's type
    // includes `undefined`, which `JsonValue` excludes), and the template
    // builds failed type-checking their regenerated `payload-types.ts`.
    const fileName = 'payload-types.ts'
    const options: ts.CompilerOptions = {
      exactOptionalPropertyTypes: false,
      module: ts.ModuleKind.ESNext,
      moduleResolution: ts.ModuleResolutionKind.Bundler,
      noEmit: true,
      skipLibCheck: true,
      strict: true,
      target: ts.ScriptTarget.ES2022,
    }
    const host = ts.createCompilerHost(options)
    const getSourceFile = host.getSourceFile.bind(host)
    host.getSourceFile = (name, languageVersion, onError, shouldCreateNewSourceFile) =>
      name === fileName
        ? ts.createSourceFile(name, compiled, languageVersion, true)
        : getSourceFile(name, languageVersion, onError, shouldCreateNewSourceFile)
    host.fileExists = (name) => name === fileName || ts.sys.fileExists(name)
    host.readFile = (name) => (name === fileName ? compiled : ts.sys.readFile(name))

    const program = ts.createProgram([fileName], options, host)
    const ts2411 = ts
      .getPreEmitDiagnostics(program)
      .filter((diagnostic) => diagnostic.code === 2411)
      .map((diagnostic) => ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n'))

    expect(ts2411).toEqual([])
  })
  it('should preserve nullable alternatives when splitting object schemas', async () => {
    // @ts-expect-error partial config
    const config: Config = {
      collections: [{ slug: 'media', fields: [], upload: true }],
      upload: {
        transformers: [
          {
            slug: 'test-transformer',
            mimeTypes: ['image/*'],
            transformDefinitions: [
              {
                key: 'caption',
                schema: {
                  type: ['object', 'null'],
                  properties: { text: { type: 'string' } },
                  required: ['text'],
                },
              },
            ],
          },
        ],
      },
    }

    const { jsonSchema } = configToJSONSchema(sanitizeConfig(config), 'text')
    const objectSchema = (
      (jsonSchema.$defs?.UploadTransforms?.anyOf as JSONSchema4[])[0]!.allOf as JSONSchema4[]
    )[0]!
    const caption = objectSchema.properties!.caption as JSONSchema4

    // The `null` alternative stays outside the additionalProperties
    // intersection, so the generated type still accepts `null` like
    // runtime validation does.
    expect(caption.anyOf).toHaveLength(2)
    expect((caption.anyOf as JSONSchema4[])[1]).toStrictEqual({ type: 'null' })

    const compiled = await compile(jsonSchema, 'Config', {
      bannerComment: '',
      style: { singleQuote: true },
      unreachableDefinitions: true,
      cwd: process.cwd(),
    })

    expect(compiled).toMatch(/caption\?:[\s\S]*?\| null/)
  })

  it('should not add an excluded object alternative and should keep non-object constraints', async () => {
    // @ts-expect-error partial config
    const config: Config = {
      collections: [{ slug: 'media', fields: [], upload: true }],
      upload: {
        transformers: [
          {
            slug: 'test-transformer',
            mimeTypes: ['image/*'],
            transformDefinitions: [
              {
                key: 'label',
                schema: {
                  type: ['string', 'null'],
                  properties: { text: { type: 'string' } },
                },
              },
              {
                key: 'mode',
                schema: {
                  type: ['object', 'string'],
                  properties: { text: { type: 'string' } },
                  enum: ['draft', 'published'],
                },
              },
              {
                key: 'tags',
                schema: {
                  type: ['object', 'array'],
                  properties: { text: { type: 'string' } },
                  items: { type: 'string' },
                  minItems: 1,
                  maxItems: 3,
                },
              },
            ],
          },
        ],
      },
    }

    const { jsonSchema } = configToJSONSchema(sanitizeConfig(config), 'text')
    const objectSchema = (
      (jsonSchema.$defs?.UploadTransforms?.anyOf as JSONSchema4[])[0]!.allOf as JSONSchema4[]
    )[0]!
    const props = objectSchema.properties!

    // An explicit type that excludes objects must not gain an object
    // alternative just because `properties` is present.
    const label = props.label as JSONSchema4
    expect(label.anyOf).toBeUndefined()
    expect(label.type).toStrictEqual(['string', 'null'])

    // Constraints on the non-object alternatives survive the split.
    const mode = props.mode as JSONSchema4
    expect((mode.anyOf as JSONSchema4[])[1]).toStrictEqual({
      type: 'string',
      enum: ['draft', 'published'],
    })
    const tags = props.tags as JSONSchema4
    expect((tags.anyOf as JSONSchema4[])[1]).toStrictEqual({
      type: 'array',
      items: { type: 'string' },
      minItems: 1,
      maxItems: 3,
    })

    const compiled = await compile(jsonSchema, 'Config', {
      bannerComment: '',
      style: { singleQuote: true },
      unreachableDefinitions: true,
      cwd: process.cwd(),
    })

    expect(compiled).toMatch(/label\?: string \| null/)
    expect(compiled).toMatch(/'draft' \| 'published'/)
  })
})
