import type { FlattenedField } from 'payload'

import { escapeRegExp } from 'payload'
import { describe, expect, it } from 'vitest'

import { baseLetter, mongooseAccentInsensitive } from './mongooseAccentInsensitive.js'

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
const LETTER_GROUP = /^\(\?:\[\p{L}+\]\(\?-i:\[\u0300-\u036f\]\)\*\)$/u

/** Every Unicode scalar value. */
function* allCharacters() {
  for (let codePoint = 0; codePoint <= 0x10ffff; codePoint++) {
    if (codePoint < 0xd800 || codePoint > 0xdfff) {
      yield String.fromCodePoint(codePoint)
    }
  }
}

/** Letters by base letter, for letters whose canonical decomposition differs from themselves. */
const lettersByBase = () => {
  const groups = new Map<string, string[]>()

  for (const char of allCharacters()) {
    const base = /^\p{L}$/u.test(char) && char.normalize('NFD') !== char && baseLetter(char)

    if (base) {
      groups.set(base, [...(groups.get(base) ?? [base]), char])
    }
  }

  return groups
}

describe('mongooseAccentInsensitive', () => {
  it('matches accented and unaccented text in both directions, in any case', () => {
    expect(matches('silvia', 'Sílvia')).toBe(true)
    expect(matches('Sílvia', 'Silvia')).toBe(true)
    expect(matches('SILVIA', 'sílvia')).toBe(true)
    expect(matches('sarka', 'Šárka')).toBe(true)
    expect(matches('silvia', 'Silvio')).toBe(false)
  })

  it('makes every character match itself, adding only letter groups', () => {
    const failures: string[] = []

    for (const char of allCharacters()) {
      const codePoint = char.codePointAt(0)!

      // Every BMP character, and every letter elsewhere.
      if (codePoint > 0xffff && !/^\p{L}$/u.test(char)) {
        continue
      }

      const pattern = transform(char)
      const wellFormed = pattern === escapeRegExp(char) || LETTER_GROUP.test(pattern)

      if (!wellFormed || !new RegExp(pattern, 'iu').test(char)) {
        failures.push(`U+${codePoint.toString(16).padStart(4, '0')}`)
      }
    }

    expect(failures).toEqual([])
  })

  it('makes every letter match every other letter with the same base, composed or decomposed', () => {
    const failures: string[] = []
    let pairs = 0

    for (const letters of lettersByBase().values()) {
      const stored = letters.flatMap((letter) => [letter.normalize('NFC'), letter.normalize('NFD')])

      for (const search of letters) {
        const regExp = new RegExp(`^${transform(search)}$`, 'iu')

        for (const text of stored) {
          pairs++

          if (!regExp.test(text)) {
            failures.push(`${JSON.stringify(search)} / ${JSON.stringify(text)}`)
          }
        }
      }
    }

    expect(failures).toEqual([])
    expect(pairs).toBeGreaterThan(60_000)
  })

  it('matches partly composed forms of stacked diacritics in either direction', () => {
    // Canonically equivalent: `ẹ` + U+0302 + U+0301, `ệ` + U+0301, `ế` + U+0323, and NFD.
    const forms = ['ẹ\u0302\u0301', 'ệ\u0301', 'ế\u0323', 'e\u0323\u0302\u0301']
    // NFC of `e` + four U+0323 + U+0302 is `ệ` + three U+0323.
    const manyMarks = 'e\u0323\u0323\u0323\u0323\u0302'

    for (const search of [...forms, manyMarks]) {
      for (const stored of [...forms, manyMarks, manyMarks.normalize('NFC'), 'e']) {
        expect(matches(search, stored)).toBe(true)
      }
    }
  })

  it('matches singleton canonical equivalents in both directions', () => {
    for (const [a, b] of [
      ['\uf900', '\u8c48'],
      ['\u2126', '\u03a9'],
      ['\u212a', 'K'],
      ['\u212b', '\u00c5'],
      ['\u1f71', '\u03ac'],
    ] as const) {
      expect(matches(a, b)).toBe(true)
      expect(matches(b, a)).toBe(true)
    }
  })

  it('leaves characters without a base letter plus diacritics as typed', () => {
    for (const text of ['한국', 'が', '2-1 #']) {
      expect(transform(text)).toBe(escapeRegExp(text))
    }
    // `ß` is a base letter without precomposed variants: it matches itself, with or without marks.
    expect(matches('ß', 'ß\u0301')).toBe(true)
    expect(matches('ß', 'ss')).toBe(false)
    // `ø` and `æ` are base letters of their own: `ǿ` and `ǽ` decompose to them plus diacritics.
    expect(matches('ø', 'ǿ')).toBe(true)
    expect(matches('æ', 'ǽ')).toBe(true)
    expect(matches('o', 'ø')).toBe(false)
    expect(matches('ae', 'æ')).toBe(false)
  })

  it('ignores diacritics on letters without precomposed variants, in both directions', () => {
    expect(matches('q\u0301x', 'qx')).toBe(true)
    expect(matches('qx', 'q\u0301x')).toBe(true)
    expect(matches('q\u0301x', 'q\u0301x')).toBe(true)
  })

  it('does not let case-insensitive matching turn ignored marks into letters', () => {
    // Under the `i` option, U+0345 folds to Greek iota.
    expect(matches('ab', 'a\u03b9b')).toBe(false)
    expect(matches('ab', 'a\u0399b')).toBe(false)
    expect(matches('ab', 'a\u0345b')).toBe(true)
    expect(matches('ab', 'A\u0301B')).toBe(true)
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

  it('rejects a pattern that an earlier handler changed', () => {
    expect(() => transform('cafe', '^cafe')).toThrow(
      'Operator handler "mongoose-accent-insensitive" must be listed before handlers that change the pattern.',
    )
  })

  it('lets a later handler add syntax around each letter group', () => {
    const anchored = new RegExp(`^${transform('cafe')}$`, 'iu')
    const repeated = new RegExp(`^${transform('cafe')}+$`, 'iu')

    expect(anchored.test('Café')).toBe(true)
    expect(anchored.test('Um café')).toBe(false)
    // The quantifier applies to the whole letter group, so `é` can repeat.
    expect(repeated.test('Caféé')).toBe(true)
    expect(repeated.test('Cafés')).toBe(false)
  })

  it('keeps every pattern within 16 KiB, falling back to the default pattern', () => {
    for (const letter of ['o', 'Ö', 'ω', 'x']) {
      for (const length of [1, 64, 256, 4096]) {
        const value = letter.repeat(length)
        const pattern = transform(value)

        expect(new TextEncoder().encode(pattern).length).toBeLessThanOrEqual(16_384)
        expect(new RegExp(pattern, 'iu').test(value)).toBe(true)
      }
    }
    // The largest group takes 190 bytes, so any 86 letters still fit.
    expect(transform('o'.repeat(86))).not.toBe('o'.repeat(86))
    expect(transform('o'.repeat(4096))).toBe('o'.repeat(4096))
  })

  it('builds the pattern in linear time when many marks follow a letter', () => {
    // Canonical reordering of these marks takes seconds; the preset never normalizes them.
    const value = `e${'\u0301'.repeat(40_000)}${'\u0323'.repeat(40_000)}`
    const started = performance.now()

    expect(matches(value, 'e')).toBe(true)
    expect(performance.now() - started).toBeLessThan(200)
  })

  it('matches in linear time on adversarial input', () => {
    const value = 'a'.repeat(80)
    const pattern = transform(value)
    const text = `${'a\u0301'.repeat(20_000)}!`
    const started = performance.now()

    expect(pattern).not.toBe(value)
    new RegExp(pattern, 'iu').test(text)

    expect(performance.now() - started).toBeLessThan(1000)
  })
})
