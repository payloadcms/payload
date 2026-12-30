import { describe, expect, it } from 'vitest'

import { optionsReducer } from './optionsReducer.js'

const mockI18n = {
  language: 'en',
  t: (key: string) => (key === 'general:untitled' ? 'Untitled' : key),
} as any

const mockCollection = {
  admin: { useAsTitle: 'title' },
  fields: [{ name: 'title', type: 'text' }],
  labels: { plural: 'Categories' },
  slug: 'categories',
} as any

const mockConfig = {
  admin: { dateFormat: 'MM/dd/yyyy' },
} as any

const add = (state: any, docs: any[], ids: number[] = [], collection: any = mockCollection) =>
  optionsReducer(state, {
    type: 'ADD',
    collection,
    config: mockConfig,
    docs,
    i18n: mockI18n,
    ids,
    sort: true,
  })

describe('optionsReducer ADD untitled fallback', () => {
  it('replaces an untitled fallback label when a later ADD carries the real title', () => {
    const first = add([], [{ id: 1, title: null }], [1])

    expect(first[0].options).toHaveLength(1)
    expect(first[0].options[0].label).toBe('Untitled - ID: 1')

    const result = add(first, [{ id: 1, title: 'Shoes' }], [1])

    expect(result[0].options).toHaveLength(1)
    expect(result[0].options[0].label).toBe('Shoes')
  })

  it('replaces an ids placeholder when a later ADD carries the doc', () => {
    const first = add([], [], [1])

    expect(first[0].options).toHaveLength(1)
    expect(first[0].options[0]).toMatchObject({
      allowEdit: false,
      label: 'Untitled - ID: 1',
      value: 1,
    })

    const result = add(first, [{ id: 1, title: 'Shoes' }], [1])

    expect(result[0].options).toHaveLength(1)
    expect(result[0].options[0].label).toBe('Shoes')
    expect(result[0].options[0]).not.toHaveProperty('allowEdit')
  })

  it('replaces a fallback label stored under a translated plural group label', () => {
    const translatedCollection = {
      ...mockCollection,
      labels: { plural: { en: 'Categories' } },
    } as any

    const first = add(
      [],
      [
        { id: 1, title: null },
        { id: 2, title: 'Bananas' },
      ],
      [1],
      translatedCollection,
    )

    expect(first).toHaveLength(1)
    expect(first[0].label).toBe('Categories')
    expect(first[0].options.map((option) => option.label)).toEqual(['Bananas', 'Untitled - ID: 1'])

    const result = add(first, [{ id: 1, title: 'Apples' }], [1], translatedCollection)

    expect(result).toHaveLength(1)
    expect(result[0].options).toHaveLength(2)
    expect(result[0].options.map((option) => option.label)).toEqual(['Apples', 'Bananas'])
  })

  it('keeps an untitled label when the incoming doc still has no title', () => {
    const first = add([], [{ id: 1, title: null }], [1])
    const result = add(first, [{ id: 1, title: null }], [1])

    expect(result[0].options).toHaveLength(1)
    expect(result[0].options[0].label).toBe('Untitled - ID: 1')
  })

  it('does not overwrite a real title with a later untitled doc', () => {
    const first = add([], [{ id: 1, title: 'Shoes' }], [1])
    const result = add(first, [{ id: 1, title: null }], [1])

    expect(result[0].options).toHaveLength(1)
    expect(result[0].options[0].label).toBe('Shoes')
  })
})
