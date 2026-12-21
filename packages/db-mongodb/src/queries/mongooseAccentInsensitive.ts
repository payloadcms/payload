import { APIError, escapeRegExp } from 'payload'

import type { MongooseOperatorHandler } from '../types.js'

const HANDLER_NAME = 'mongoose-accent-insensitive'

/** Combining diacritical marks, which follow the base letter in decomposed (NFD) text. */
const COMBINING_MARK = /^[\u0300-\u036f]$/
const LETTER = /^\p{L}$/u

/**
 * Accented variants of each base letter. Every variant decomposes (NFD) to the base letter followed
 * by combining marks, except `ø`, which has no decomposition and is listed so `o` matches it.
 */
export const VARIANTS: Readonly<Record<string, string>> = {
  a: 'aàáâãäåāăąǎ',
  c: 'cçćĉċč',
  d: 'dď',
  e: 'eèéêëēĕėęě',
  g: 'gĝğġģ',
  h: 'hĥ',
  i: 'iìíîïĩīĭįǐ',
  j: 'jĵ',
  k: 'kķ',
  l: 'lĺļľ',
  n: 'nñńņň',
  o: 'oòóôõöøōŏőǒ',
  r: 'rŕŗř',
  s: 'sśŝşšș',
  t: 'tţťț',
  u: 'uùúûüũūŭůűųǔ',
  w: 'wŵ',
  y: 'yýÿŷ',
  z: 'zźżž',
}

/** Longer values keep the default pattern, well within MongoDB's regular expression size limit. */
const MAX_VALUE_LENGTH = 256

/** Adds a letter and its single-code-point case variants to a character class. */
const addCaseVariants = (members: Set<string>, letter: string): void => {
  for (const variant of [letter, letter.toLowerCase(), letter.toUpperCase()]) {
    if (LETTER.test(variant)) {
      members.add(variant)
    }
  }
}

/** Most combining marks of one letter whose combinations are listed, enough for stacked diacritics. */
const MAX_MARKS = 4

/**
 * Pattern for a typed letter and the combining marks typed after it, or `undefined` when they stay as
 * typed: an unaccented letter without variants, or a letter that does not decompose to a base letter
 * plus combining marks (such as `ß` or Hangul).
 *
 * The group matches the typed letter, the base letter, its listed variants, and every precomposed
 * letter formed by the base and a subset of the marks, such as `ẹ`, `ê` and `ệ` for `e` + U+0323 +
 * U+0302, so stored text matches in any canonically equivalent form. Combining marks may follow. The
 * class holds letters only, which are literal inside a character class, and is disjoint from the
 * combining-mark class after it, so matching stays linear. The non-capturing group makes a quantifier
 * added by a later handler apply to the whole letter.
 */
const letterPattern = (char: string, typedMarks: string): string | undefined => {
  if (!LETTER.test(char)) {
    return undefined
  }

  const [base = '', ...marks] = [...(char + typedMarks).normalize('NFD')]

  if (!LETTER.test(base) || !marks.every((mark) => COMBINING_MARK.test(mark))) {
    return undefined
  }

  const composedForms: string[] = []
  const combinable = marks.slice(0, MAX_MARKS)

  for (let subset = 1; subset < 1 << combinable.length; subset++) {
    const selected = combinable.filter((_, index) => subset & (1 << index)).join('')
    const composed = (base + selected).normalize('NFC')

    if ([...composed].length === 1) {
      composedForms.push(composed)
    }
  }

  const variants = VARIANTS[base.toLowerCase()]

  if (!variants && composedForms.length === 0) {
    return undefined
  }

  const members = new Set<string>()

  for (const letter of [...(variants ?? base), ...composedForms, char]) {
    addCaseVariants(members, letter)
  }

  return `(?:[${[...members].join('')}][\u0300-\u036f]*)`
}

/**
 * Makes MongoDB `contains`, `like`, and `not_like` comparisons accent-insensitive for `text` and
 * `textarea` fields, so `cafe` matches `Café` and `CAFÉ`, and text stored decomposed (NFD).
 *
 * The pattern is built from the search value, never by parsing a regular expression: each letter
 * becomes a group and every other character is escaped, so the input stays literal and every
 * character still matches itself. List this handler before any handler that changes the pattern;
 * handlers after it can add regular expression syntax around its letter groups.
 */
export const mongooseAccentInsensitive = (): MongooseOperatorHandler => ({
  name: HANDLER_NAME,
  fieldTypes: ['text', 'textarea'],
  operators: ['contains', 'like', 'not_like'],
  transformRegex: ({ pattern, value }) => {
    if (pattern !== escapeRegExp(value)) {
      throw new APIError(
        `Operator handler "${HANDLER_NAME}" must be listed before handlers that change the pattern.`,
      )
    }

    if (value.length > MAX_VALUE_LENGTH) {
      return pattern
    }

    const chars = [...value]
    let result = ''
    let index = 0

    while (index < chars.length) {
      const char = chars[index]!
      let marks = ''
      let next = index + 1

      while (next < chars.length && COMBINING_MARK.test(chars[next]!)) {
        marks += chars[next]
        next++
      }

      result += letterPattern(char, marks) ?? escapeRegExp(char + marks)
      index = next
    }

    return result
  },
})
