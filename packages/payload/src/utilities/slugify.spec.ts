import { describe, expect, it } from 'vitest'

import { slugify } from './slugify.js'

describe('slugify', () => {
  it('slugifies a title with spaces', () => {
    expect(slugify('Hello World')).toBe('hello-world')
  })

  it('returns an empty string for a title with no slug characters', () => {
    expect(slugify('!!!')).toBe('')
  })

  it('does not leave a lone hyphen for non-Latin titles', () => {
    expect(slugify('Привет мир')).toBe('')
    expect(slugify('Добрый день')).toBe('')
  })

  it('trims leading and trailing hyphens', () => {
    expect(slugify('-hello-')).toBe('hello')
  })

  it('returns undefined for undefined', () => {
    expect(slugify(undefined)).toBeUndefined()
  })
})
