import type { JSONSchema4 } from 'json-schema'

import { describe, expect, it } from 'vitest'

import { sanitizeJsonSchema } from './sanitizeJsonSchema.js'

const optionalSelect = (): JSONSchema4 => ({ type: ['string', 'null'], enum: ['start', 'center'] })

describe('sanitizeJsonSchema', () => {
  it('lets optional selects accept null, at the top level and inside block rows', () => {
    const schema = sanitizeJsonSchema({
      type: 'object',
      properties: {
        align: optionalSelect(),
        layout: {
          type: ['array', 'null'],
          items: {
            oneOf: [{ type: 'object', properties: { align: optionalSelect() } }],
          },
        },
      },
    })

    expect(schema.properties?.align?.enum).toEqual(['start', 'center', null])
    expect(
      ((schema.properties?.layout?.items as JSONSchema4).oneOf?.[0] as JSONSchema4).properties
        ?.align?.enum,
    ).toEqual(['start', 'center', null])
  })

  it('leaves required selects unchanged', () => {
    const schema = sanitizeJsonSchema({
      type: 'object',
      properties: { align: { type: 'string', enum: ['start', 'center'] } },
    })

    expect(schema.properties?.align?.enum).toEqual(['start', 'center'])
  })

  it('leaves literal values that look like schemas unchanged', () => {
    const schema = sanitizeJsonSchema({
      type: 'object',
      properties: {
        settings: {
          type: 'object',
          const: optionalSelect(),
          default: optionalSelect(),
          examples: [optionalSelect()],
        },
      },
    })

    const settings = schema.properties?.settings
    expect(settings?.default).toEqual(optionalSelect())
    expect(settings?.const).toEqual(optionalSelect())
    expect(settings?.examples).toEqual([optionalSelect()])
  })

  it('still reaches a field named like a keyword', () => {
    const schema = sanitizeJsonSchema({
      type: 'object',
      properties: { default: optionalSelect() },
    })

    expect(schema.properties?.default?.enum).toEqual(['start', 'center', null])
  })
})
