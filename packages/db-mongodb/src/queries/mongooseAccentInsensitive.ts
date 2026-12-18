import type { MongooseOperatorHandler } from '../types.js'

const COMBINING_MARKS = /[\u0300-\u036f]/g

/** Accented variants of each base letter, lowercase and uppercase. */
const VARIANTS: Record<string, string> = {
  a: 'aàáâãäåāăą',
  c: 'cçćĉċč',
  e: 'eèéêëēĕėęě',
  i: 'iìíîïĩīĭį',
  n: 'nñńņň',
  o: 'oòóôõöøōŏő',
  u: 'uùúûüũūŭůűų',
  y: 'yýÿŷ',
}

const CLASSES: Record<string, string> = Object.fromEntries(
  Object.entries(VARIANTS).map(([letter, variants]) => [
    letter,
    // Combining marks follow the letter when stored text is decomposed (NFD).
    `[${variants}${variants.toUpperCase()}][\u0300-\u036f]*`,
  ]),
)

/** Longer values keep the default pattern, well within MongoDB's regular expression size limit. */
const MAX_VALUE_LENGTH = 256

/**
 * Makes MongoDB `contains`, `like`, and `not_like` comparisons accent-insensitive for `text` and
 * `textarea` fields, so `cafe` matches `Café` and `CAFÉ`, and text stored decomposed (NFD).
 *
 * Each letter with accented variants becomes a character class listing them. Letters are never part
 * of an escape sequence produced by `escapeRegExp`, so the input stays literal, and the classes are
 * disjoint from the combining-mark class that follows them, so matching stays linear.
 */
export const mongooseAccentInsensitive = (): MongooseOperatorHandler => ({
  name: 'mongoose-accent-insensitive',
  fieldTypes: ['text', 'textarea'],
  operators: ['contains', 'like', 'not_like'],
  transformRegex: ({ pattern, value }) => {
    if (value.length > MAX_VALUE_LENGTH) {
      return pattern
    }

    let result = ''

    for (const char of pattern.normalize('NFD').replace(COMBINING_MARKS, '')) {
      result += CLASSES[char.toLowerCase()] ?? char
    }

    return result
  },
})
