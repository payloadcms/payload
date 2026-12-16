import type { Block, Field } from '../fields/config/types.js'

import { describe, expect, it } from 'vitest'

import { getLocalizationSource } from './getLocalizationSource.js'

describe('getLocalizationSource', () => {
  it('should check stored editor fields even when the adapter cannot enumerate their schemas', () => {
    const field: Field = {
      name: 'content',
      type: 'richText',
      editor: {
        CellComponent: 'TestCell',
        FieldComponent: 'TestField',
        getStoredSubFields: () => [],
        validate: () => true,
      },
    }

    expect(getLocalizationSource({ fields: [field] })).toBe('dynamic')
  })

  it('should keep an editor with only shared node fields unlocalized', () => {
    const field: Field = {
      name: 'content',
      type: 'richText',
      editor: {
        CellComponent: 'TestCell',
        FieldComponent: 'TestField',
        getSubFieldSchemas: () => [[{ type: 'text', name: 'label' }]],
        getStoredSubFields: () => [],
        validate: () => true,
      },
    }

    expect(getLocalizationSource({ fields: [field] })).toBe(false)
    expect(getLocalizationSource({ fields: [field], onlyDynamicEditors: true })).toBe(false)
  })

  it('should find a dynamic editor inside a referenced block without changing inline localization', () => {
    const fields: Field[] = [
      { name: 'title', type: 'text', localized: true },
      { name: 'layout', type: 'blocks', blocks: ['wrapper'] },
    ]
    const blocks: Block[] = [
      {
        slug: 'wrapper',
        fields: [
          { name: 'children', type: 'blocks', blocks: ['wrapper'] },
          {
            name: 'content',
            type: 'richText',
            editor: {
              CellComponent: 'TestCell',
              FieldComponent: 'TestField',
              getStoredSubFields: () => [],
              validate: () => true,
            },
          },
        ],
      },
    ]

    expect(getLocalizationSource({ blocks, fields })).toBe('inline')
    expect(getLocalizationSource({ blocks, fields, onlyDynamicEditors: true })).toBe('dynamic')
  })

  it('should inspect a shared inline block only once', () => {
    let visits = 0
    const shared: Block = {
      slug: 'shared',
      get fields() {
        visits++
        return []
      },
    }
    const fields: Field[] = [
      { name: 'header', type: 'blocks', blocks: [shared] },
      { name: 'footer', type: 'blocks', blocks: [shared] },
    ]

    expect(getLocalizationSource({ fields })).toBe(false)
    expect(visits).toBe(1)
  })

  it('should find translations after a recursive block reference and keep shared draft status', () => {
    const fields: Field[] = [{ type: 'blocks', name: 'layout', blocks: ['wrapper'] }]
    const blocks: Block[] = [
      {
        slug: 'wrapper',
        fields: [{ name: 'children', type: 'blocks', blocks: ['wrapper', 'text'] }],
      },
      { slug: 'text', fields: [{ name: 'caption', type: 'text', localized: true }] },
    ]

    expect(getLocalizationSource({ blocks, fields })).toBe('referenced')
    expect(
      getLocalizationSource({
        blocks,
        fields: [...fields, { name: 'title', type: 'text', localized: true }],
      }),
    ).toBe('inline')
    expect(getLocalizationSource({ blocks: blocks.slice(0, 1), fields })).toBe(false)
  })
})
