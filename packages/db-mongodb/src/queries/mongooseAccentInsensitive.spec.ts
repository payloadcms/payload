import type { FlattenedField } from 'payload'

import { escapeRegExp } from 'payload'
import { describe, expect, it } from 'vitest'

import { mongooseAccentInsensitive, VARIANTS } from './mongooseAccentInsensitive.js'

const field = { name: 'title', type: 'text' } as FlattenedField

const transform = (value: string, pattern = escapeRegExp(value)) =>
  mongooseAccentInsensitive().transformRegex({
    field,
    operator: 'like',
    path: 'title',
    pattern,
    value,
  })

/** Whether `text` matches the pattern the way MongoDB applies it: case-insensitive, Unicode. */
const matches = (search: string, text: string, pattern = transform(search)) =>
  new RegExp(pattern, 'iu').test(text)

/** The only shape the preset adds: a group of letters, optionally followed by combining marks. */
const EXPANDED_LETTER = /^\(\?:\[\p{L}+\]\[\u0300-\u036f\]\*\)$/u

describe('mongooseAccentInsensitive', () => {
  it('lists only variants that decompose to their base letter', () => {
    for (const [letter, variants] of Object.entries(VARIANTS)) {
      for (const variant of variants) {
        if (variant !== 'ø') {
          expect(variant.normalize('NFD').replace(/[\u0300-\u036f]/g, '')).toBe(letter)
        }
      }
    }
  })

  it('matches accented and unaccented text in both directions', () => {
    expect(matches('silvia', 'Sílvia')).toBe(true)
    expect(matches('Sílvia', 'Silvia')).toBe(true)
    expect(matches('SILVIA', 'sílvia')).toBe(true)
    expect(matches('sarka', 'Šárka')).toBe(true)
    expect(matches('silvia', 'Silvio')).toBe(false)
  })

  it('matches composed and decomposed (NFD) text for searches in either form', () => {
    const composed = 'Graduação'
    const decomposed = composed.normalize('NFD')

    for (const search of ['graduacao', composed, decomposed]) {
      expect(matches(search, composed)).toBe(true)
      expect(matches(search, decomposed)).toBe(true)
    }
  })

  it('makes every character match itself, adding only letter groups', () => {
    const failures: string[] = []

    for (let codePoint = 0; codePoint <= 0xffff; codePoint++) {
      if (codePoint >= 0xd800 && codePoint <= 0xdfff) {
        continue
      }

      const char = String.fromCodePoint(codePoint)
      const pattern = transform(char)
      const wellFormed = pattern === escapeRegExp(char) || EXPANDED_LETTER.test(pattern)
      let regex: RegExp | undefined

      try {
        regex = new RegExp(pattern, 'iu')
      } catch {
        // Reported below.
      }

      // A letter that decomposes to a letter plus marks in the handled range also matches both forms.
      const decomposable = /^\p{L}[\u0300-\u036f]+$/u.test(char.normalize('NFD'))

      if (
        !wellFormed ||
        !regex?.test(char) ||
        (decomposable && (!regex.test(char.normalize('NFC')) || !regex.test(char.normalize('NFD'))))
      ) {
        failures.push(`U+${codePoint.toString(16).padStart(4, '0')}`)
      }
    }

    expect(failures).toEqual([])
  })

  it('leaves characters without a single base letter literal', () => {
    expect(transform('ß')).toBe('ß')
    expect(transform('æ')).toBe('æ')
    expect(transform('한국')).toBe('한국')
    expect(transform('b2-b')).toBe('b2-b')
  })

  it('keeps a combining mark that follows a literal character', () => {
    const search = 'q\u0301x'

    expect(matches(search, search)).toBe(true)
    expect(matches(search, 'qx')).toBe(false)
  })

  it('keeps the escaped input literal', () => {
    for (const [search, text] of [
      ['.*', 'anything'],
      ['a.b', 'axb'],
      ['\\p{L}', 'x'],
      ['[a]', 'a'],
      ['(?i)', 'i'],
    ] as const) {
      expect(matches(search, text)).toBe(false)
      expect(matches(search, search)).toBe(true)
    }
  })

  it('keeps a quantifier from an earlier handler applied to the whole letter', () => {
    const pattern = transform('cafe', '^ca+fe?$')

    expect(matches('', 'Caaafé', pattern)).toBe(true)
    expect(matches('', 'Caf', pattern)).toBe(true)
    expect(matches('', 'Caf\u0301e\u0301', pattern)).toBe(false)
  })

  it('matches through regular expression syntax from earlier handlers', () => {
    const cases: Array<[pattern: string, matching: string[], nonMatching: string[]]> = [
      ['^cafe', ['Café com leite'], ['Um café']],
      ['\\bcafe\\b', ['Um Cafe forte'], ['Cafeteria']],
      ['(?:cafe|cha)$', ['Um chá'], ['Café com leite']],
      ['(?<drink>cafe)\\k<drink>', ['caféCafé'], ['Café']],
      ['(?<!x)cafe', ['Café'], ['xcafé']],
      ['(?=c)cafe', ['Café'], ['Tea']],
      ['caf[eé]', ['cafe', 'café'], ['cafè']],
      ['caf[^e]', ['cafa'], ['cafe']],
      ['\\p{Lu}afe', ['Cafe'], ['1afe']],
      ['\\u{63}afe', ['Café'], ['bafe']],
      ['\\cJcafe', ['\ncafé'], ['café']],
      ['\\x63afe', ['Café'], ['bafe']],
    ]

    for (const [pattern, matching, nonMatching] of cases) {
      const transformed = transform('cafe', pattern)

      for (const text of matching) {
        expect(matches('', text, transformed), `${pattern} on ${text}`).toBe(true)
      }
      for (const text of nonMatching) {
        expect(matches('', text, transformed), `${pattern} on ${text}`).toBe(false)
      }
    }
  })

  it('keeps PCRE syntax that JavaScript lacks unchanged', () => {
    for (const syntax of [
      '\\Qa.e\\E',
      '\\A',
      '(?i)',
      '(?i-m:',
      '(?#note)',
      '(?(name)',
      '(?P<name>',
      '(?P=name)',
      '(*UTF)',
      '[[:alpha:]]',
      '\\g{name}',
    ]) {
      const transformed = transform('cafe', `${syntax}cafe`)

      expect(transformed.slice(0, syntax.length), syntax).toBe(syntax)
      expect(transformed.slice(syntax.length), syntax).toBe(transform('cafe'))
    }
  })

  it('keeps the pattern for values longer than 256 characters', () => {
    const long = 'a'.repeat(257)

    expect(transform(long)).toBe(long)
    expect(transform('a'.repeat(256))).not.toBe('a'.repeat(256))
  })

  it('matches in linear time on adversarial input', () => {
    const regex = new RegExp(transform('a'.repeat(256)), 'iu')
    const text = `${'a\u0301'.repeat(20_000)}!`
    const started = performance.now()

    regex.test(text)

    expect(performance.now() - started).toBeLessThan(1000)
  })
})
