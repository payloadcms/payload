import { APIError, escapeRegExp } from 'payload'

import type { MongooseOperatorHandler } from '../types.js'

const HANDLER_NAME = 'mongoose-accent-insensitive'

/** Combining diacritical marks, which follow the base letter in decomposed (NFD) text. */
const COMBINING_MARK = /^[\u0300-\u036f]$/
const COMBINING_MARKS = /[\u0300-\u036f]/g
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

/**
 * Pattern for one letter, or `undefined` when it stays as typed: an unaccented letter without
 * variants, or a letter that does not decompose to a single base letter plus marks (such as `ß`).
 *
 * The group matches the letter itself, its case variants, its base letter and the listed variants,
 * each optionally followed by combining marks. The class holds letters only, which are literal inside
 * a character class, and is disjoint from the combining-mark class after it, so matching stays
 * linear. The non-capturing group makes a quantifier added by a later handler apply to the whole
 * letter.
 */
const letterPattern = (letter: string): string | undefined => {
  if (!LETTER.test(letter)) {
    return undefined
  }

  const base = letter.normalize('NFD').replace(COMBINING_MARKS, '').toLowerCase()
  const variants = VARIANTS[base]

  if (!variants && (base === letter.toLowerCase() || !LETTER.test(base))) {
    return undefined
  }

  const members = new Set<string>()

  for (const variant of variants ?? base) {
    addCaseVariants(members, variant)
  }
  // The letter itself and its composed equivalent, such as `ά` (U+1F71) and `ά` (U+03AC).
  addCaseVariants(members, letter)
  addCaseVariants(members, letter.normalize('NFC'))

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

      // A letter typed with combining marks is read as the letter they compose; marks NFC cannot
      // compose into it remain after it and are matched by the group's combining-mark class.
      const letter = marks ? [...(char + marks).normalize('NFC')][0]! : char

      result += letterPattern(letter) ?? escapeRegExp(char + marks)
      index = next
    }

    return result
  },
})
