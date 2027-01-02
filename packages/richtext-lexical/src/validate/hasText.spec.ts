import { describe, expect, it } from 'vitest'

import { hasText } from './hasText.js'

const paragraph = (children: unknown[] = []) =>
  ({
    children,
    direction: null,
    format: '',
    indent: 0,
    textFormat: 0,
    textStyle: '',
    type: 'paragraph',
    version: 1,
  }) as never

const textNode = (text: string) =>
  ({
    detail: 0,
    format: 0,
    mode: 'normal',
    style: '',
    text,
    type: 'text',
    version: 1,
  }) as never

const uploadNode = () =>
  ({
    type: 'upload',
    value: { id: '1' },
    version: 1,
  }) as never

const state = (children: unknown[]) =>
  ({
    root: {
      children,
      direction: null,
      format: '',
      indent: 0,
      type: 'root',
      version: 1,
    },
  }) as never

describe('hasText', () => {
  it('returns false for null, undefined and a root with no children', () => {
    expect(hasText(null)).toBe(false)
    expect(hasText(undefined)).toBe(false)
    expect(hasText(state([]))).toBe(false)
  })

  it('returns false for a single empty paragraph', () => {
    expect(hasText(state([paragraph()]))).toBe(false)
    expect(hasText(state([paragraph([textNode('')])]))).toBe(false)
  })

  it('returns false when every paragraph is empty', () => {
    expect(hasText(state([paragraph(), paragraph()]))).toBe(false)
    expect(hasText(state([paragraph(), paragraph(), paragraph()]))).toBe(false)
    expect(hasText(state([paragraph(), paragraph([textNode('')])]))).toBe(false)
    expect(hasText(state([paragraph([textNode('')]), paragraph([textNode('')])]))).toBe(false)
  })

  it('returns true when any paragraph has text', () => {
    expect(hasText(state([paragraph([textNode('hello')])]))).toBe(true)
    expect(hasText(state([paragraph(), paragraph([textNode('hello')])]))).toBe(true)
  })

  it('returns true for content without text', () => {
    expect(hasText(state([paragraph([uploadNode()])]))).toBe(true)
    expect(hasText(state([paragraph(), paragraph([uploadNode()])]))).toBe(true)
  })
})
