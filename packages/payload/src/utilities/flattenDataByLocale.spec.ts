import type { Field, FlattenedBlock } from '../fields/config/types.js'
import type { PayloadRequest } from '../types/index.js'

import { describe, expect, it } from 'vitest'

import { flattenDataByLocale, projectDataByLocale } from './flattenDataByLocale.js'

const localizedText = (name: string): Field => ({
  name,
  type: 'text',
})

describe('flattenDataByLocale', () => {
  it('should skip stored editor nodes when their schemas have no localized fields', () => {
    const body = { root: { children: [] } }
    let schemaReads = 0
    const fields: Field[] = [
      {
        name: 'body',
        type: 'richText',
        editor: {
          CellComponent: 'TestCell',
          FieldComponent: 'TestField',
          getStoredSubFields: () => {
            throw new Error('Read a fully shared editor')
          },
          getSubFieldSchemas: () => {
            schemaReads++
            return [[{ name: 'label', type: 'text' }]]
          },
          validate: () => true,
        },
      },
    ]
    const req = { payload: { config: { blocks: [] } } } as unknown as PayloadRequest

    for (const locale of ['en', 'fr']) {
      const view = projectDataByLocale({
        configBlockReferences: [],
        docWithLocales: { body },
        fields,
        locale,
        req,
      })
      expect(view.body).toBe(body)
    }
    expect(schemaReads).toBe(1)
  })

  it('should reuse untouched rows and editor values when reading one locale', () => {
    const fields: Field[] = [
      { name: 'rows', type: 'array', fields: [{ name: 'title', type: 'text', localized: true }] },
      { name: 'body', type: 'richText', localized: true },
    ]
    const original = {
      rows: [{ id: 'shared' }, { id: 'translated', title: { en: 'Hello', fr: 'Bonjour' } }],
      body: { en: { root: {} }, fr: { root: {} } },
    }
    const view = projectDataByLocale({
      configBlockReferences: [],
      docWithLocales: original,
      fields,
      locale: 'fr',
    })

    expect(view.body).toBe(original.body.fr)
    expect(view.rows[0]).toBe(original.rows[0])
    expect(view.rows[1]).toEqual({ id: 'translated', title: 'Bonjour' })
    expect(original.rows[1]?.title).toEqual({ en: 'Hello', fr: 'Bonjour' })
  })

  it('should copy only the selected locale and keep its mutable values isolated', () => {
    const selected = { children: [{ text: 'French' }] }
    const result = flattenDataByLocale({
      configBlockReferences: [],
      docWithLocales: {
        content: {
          get en() {
            throw new Error('Read an unrelated translation')
          },
          fr: selected,
        },
      },
      fields: [{ name: 'content', type: 'json', localized: true }],
      locale: 'fr',
    })

    result.content.children[0].text = 'Changed by validation'
    expect(selected.children[0].text).toBe('French')
  })

  it('should recursively flatten localized arrays, blocks, groups, named tabs, and referenced blocks', () => {
    const referencedBlock = {
      fields: [localizedText('referencedText')],
      slug: 'referenced',
    } as FlattenedBlock
    const fields: Field[] = [
      {
        name: 'localizedArray',
        type: 'array',
        fields: [localizedText('arrayText')],
        localized: true,
      },
      {
        name: 'localizedBlocks',
        type: 'blocks',
        blocks: [
          {
            fields: [localizedText('inlineText')],
            slug: 'inline',
          },
        ],
        localized: true,
      },
      {
        name: 'localizedGroup',
        type: 'group',
        fields: [localizedText('groupText')],
        localized: true,
      },
      {
        type: 'tabs',
        tabs: [
          {
            name: 'localizedTab',
            fields: [localizedText('tabText')],
            localized: true,
          },
        ],
      },
      {
        name: 'localizedReferencedBlocks',
        type: 'blocks',
        blocks: ['referenced'],
        localized: true,
      },
    ]

    const result = flattenDataByLocale({
      configBlockReferences: [referencedBlock],
      docWithLocales: {
        localizedArray: {
          en: [{ arrayText: 'array en', id: 'array-en' }],
          es: [{ arrayText: 'array es', id: 'array-es' }],
        },
        localizedBlocks: {
          en: [{ blockType: 'inline', id: 'inline-en', inlineText: 'inline en' }],
          es: [{ blockType: 'inline', id: 'inline-es', inlineText: 'inline es' }],
        },
        localizedGroup: {
          en: { groupText: 'group en' },
          es: { groupText: 'group es' },
        },
        localizedReferencedBlocks: {
          en: [
            {
              blockType: 'referenced',
              id: 'referenced-en',
              referencedText: 'referenced en',
            },
          ],
          es: [
            {
              blockType: 'referenced',
              id: 'referenced-es',
              referencedText: 'referenced es',
            },
          ],
        },
        localizedTab: {
          en: { tabText: 'tab en' },
          es: { tabText: 'tab es' },
        },
      },
      fields,
      locale: 'es',
    })

    expect(result).toEqual({
      localizedArray: [{ arrayText: 'array es', id: 'array-es' }],
      localizedBlocks: [{ blockType: 'inline', id: 'inline-es', inlineText: 'inline es' }],
      localizedGroup: { groupText: 'group es' },
      localizedReferencedBlocks: [
        {
          blockType: 'referenced',
          id: 'referenced-es',
          referencedText: 'referenced es',
        },
      ],
      localizedTab: { tabText: 'tab es' },
    })
  })

  it('should convert stored point representations at top-level and nested paths', () => {
    const referencedBlock = {
      fields: [{ name: 'referencedPoint', type: 'point' }],
      slug: 'point-reference',
    } as FlattenedBlock
    const fields: Field[] = [
      {
        name: 'localizedPoint',
        type: 'point',
        localized: true,
      },
      {
        name: 'pointGroup',
        type: 'group',
        fields: [{ name: 'groupPoint', type: 'point' }],
      },
      {
        name: 'pointArray',
        type: 'array',
        fields: [{ name: 'arrayPoint', type: 'point' }],
      },
      {
        name: 'pointBlocks',
        type: 'blocks',
        blocks: ['point-reference'],
      },
    ]

    const result = flattenDataByLocale({
      configBlockReferences: [referencedBlock],
      docWithLocales: {
        localizedPoint: {
          en: { coordinates: [1, 2], type: 'Point' },
          es: { coordinates: [3, 4], type: 'Point' },
        },
        pointArray: [
          {
            arrayPoint: { coordinates: [7, 8], type: 'Point' },
            id: 'point-row',
          },
        ],
        pointBlocks: [
          {
            blockType: 'point-reference',
            id: 'point-block',
            referencedPoint: { coordinates: [9, 10], type: 'Point' },
          },
        ],
        pointGroup: {
          groupPoint: { coordinates: [5, 6], type: 'Point' },
        },
      },
      fields,
      locale: 'es',
    })

    expect(result).toEqual({
      localizedPoint: [3, 4],
      pointArray: [{ arrayPoint: [7, 8], id: 'point-row' }],
      pointBlocks: [
        {
          blockType: 'point-reference',
          id: 'point-block',
          referencedPoint: [9, 10],
        },
      ],
      pointGroup: { groupPoint: [5, 6] },
    })
  })
})
