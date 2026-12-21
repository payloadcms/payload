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

  it('matches a partly composed letter typed or stored in any equivalent form', () => {
    // `ẹ` + U+0302 + U+0301 is canonically `ệ` + U+0301, `ế` + U+0323, and the NFD sequence.
    const forms = ['ẹ\u0302\u0301', 'ệ\u0301', 'ế\u0323', 'e\u0323\u0302\u0301']

    for (const search of forms) {
      for (const stored of [...forms, 'e', 'E']) {
        expect(
          matches(search, stored),
          `${JSON.stringify(search)} in ${JSON.stringify(stored)}`,
        ).toBe(true)
      }
    }
  })

  it('matches every precomposed Latin letter in its composed, decomposed and partial forms', () => {
    const failures: string[] = []

    for (const [start, end] of [
      [0x00c0, 0x024f],
      [0x1e00, 0x1eff],
    ] as const) {
      for (let codePoint = start; codePoint <= end; codePoint++) {
        const char = String.fromCodePoint(codePoint)
        const [base = '', ...marks] = [...char.normalize('NFD')]

        if (marks.length === 0 || !marks.every((mark) => /[\u0300-\u036f]/.test(mark))) {
          continue
        }

        // The base composed with each prefix of the marks, followed by the remaining marks.
        const forms = marks.map(
          (_, index) =>
            (base + marks.slice(0, index + 1).join('')).normalize('NFC') +
            marks.slice(index + 1).join(''),
        )

        for (const search of [char, char.normalize('NFD'), ...forms]) {
          for (const stored of [char, char.normalize('NFD'), ...forms, base]) {
            if (!matches(search, stored)) {
              failures.push(`${JSON.stringify(search)} in ${JSON.stringify(stored)}`)
            }
          }
        }
      }
    }

    expect(failures).toEqual([])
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
