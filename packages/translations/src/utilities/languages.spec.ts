import { describe, expect, it } from 'vitest'

import { extractHeaderLanguage } from './languages.js'

describe('extractHeaderLanguage', () => {
  it('should return exact match when base language tag is supported', () => {
    expect(extractHeaderLanguage('ja')).toBe('ja')
    expect(extractHeaderLanguage('en')).toBe('en')
    expect(extractHeaderLanguage('de')).toBe('de')
  })

  it('should fall back to base tag when regional tag has no exact match', () => {
    expect(extractHeaderLanguage('ja-JP')).toBe('ja')
    expect(extractHeaderLanguage('de-AT')).toBe('de')
    expect(extractHeaderLanguage('fr-BE')).toBe('fr')
  })

  it('should match exact regional tag when it is supported', () => {
    // zh-TW is in acceptedLanguages, so it should match directly
    expect(extractHeaderLanguage('zh-TW')).toBe('zh-TW')
    // bn-BD is in acceptedLanguages
    expect(extractHeaderLanguage('bn-BD')).toBe('bn-BD')
  })

  it('should fall back to base tag for unsupported regional variant of a supported regional language', () => {
    // zh-CN is not in acceptedLanguages, but zh is
    expect(extractHeaderLanguage('zh-CN')).toBe('zh')
  })

  it('should return undefined for unsupported languages', () => {
    expect(extractHeaderLanguage('xx')).toBeUndefined()
    expect(extractHeaderLanguage('xx-XX')).toBeUndefined()
  })

  it('should respect quality ordering and return highest quality supported language', () => {
    expect(extractHeaderLanguage('ja-JP;q=0.9, en;q=1.0')).toBe('en')
    expect(extractHeaderLanguage('ja-JP, en;q=0.9')).toBe('ja')
  })

  it('should skip unsupported languages and find the next supported one', () => {
    expect(extractHeaderLanguage('xx-XX, ja-JP')).toBe('ja')
    expect(extractHeaderLanguage('xx, yy, de-DE')).toBe('de')
  })

  it('should negotiate against supported languages when provided', () => {
    // am is an accepted language, but this app does not enable it, so the
    // next preference should win instead of falling back to the default
    expect(extractHeaderLanguage('am-ET,fr', ['en', 'fr'])).toBe('fr')
    expect(extractHeaderLanguage('am-ET,fr;q=0.9', ['en', 'fr'])).toBe('fr')
    // When am is enabled, am-ET still resolves to am
    expect(extractHeaderLanguage('am-ET,fr', ['en', 'am'])).toBe('am')
    expect(extractHeaderLanguage('am-ET', ['am'])).toBe('am')
    // No enabled language matches
    expect(extractHeaderLanguage('am-ET,de-DE', ['en', 'fr'])).toBeUndefined()
    // Exact regional match still wins when enabled, base tag otherwise
    expect(extractHeaderLanguage('zh-TW,fr', ['zh-TW', 'fr'])).toBe('zh-TW')
    expect(extractHeaderLanguage('zh-TW,fr', ['zh', 'fr'])).toBe('zh')
  })

  it('should skip zero-quality preferences', () => {
    // q=0 means "not acceptable", for exact and base-tag matches alike
    expect(extractHeaderLanguage('fr;q=0,de')).toBe('de')
    expect(extractHeaderLanguage('fr-BE;q=0,de')).toBe('de')
    expect(extractHeaderLanguage('fr-BE;q=0', ['fr'])).toBeUndefined()
    expect(extractHeaderLanguage('fr;q=0.0')).toBeUndefined()
    expect(extractHeaderLanguage('am-ET;q=0,fr', ['en', 'fr'])).toBe('fr')
    // Positive-quality preferences still match as before
    expect(extractHeaderLanguage('de,fr;q=0.9', ['en', 'fr'])).toBe('fr')
    expect(extractHeaderLanguage('fr;q=0.9,de;q=0.8')).toBe('fr')
  })

  it('should handle empty string', () => {
    // empty string produces one entry with empty language, which won't match
    expect(extractHeaderLanguage('')).toBeUndefined()
  })
})
