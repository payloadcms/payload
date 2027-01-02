import { describe, expect, it } from 'vitest'

import { buildSearchParams } from './buildSearchParams.js'

describe('buildSearchParams', () => {
  it('should serialize joins: false', () => {
    expect(buildSearchParams({ joins: false })).toBe('?joins=false')
  })

  it('should preserve joins: false alongside other query parameters', () => {
    expect(buildSearchParams({ depth: 1, joins: false, limit: 10 })).toBe(
      '?depth=1&limit=10&joins=false',
    )
  })

  it('should serialize joins object query options', () => {
    expect(buildSearchParams({ joins: { posts: { limit: 5 } } })).toBe(
      '?joins%5Bposts%5D%5Blimit%5D=5',
    )
  })

  it('should omit joins when undefined', () => {
    expect(buildSearchParams({ joins: undefined })).toBe('')
  })

  it('should serialize fallbackLocale: false', () => {
    expect(buildSearchParams({ fallbackLocale: false })).toBe('?fallback-locale=false')
  })
})
