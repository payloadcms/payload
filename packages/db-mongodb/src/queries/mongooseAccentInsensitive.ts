import { APIError, escapeRegExp } from 'payload'

import type { MongooseOperatorHandler } from '../types.js'

const HANDLER_NAME = 'mongoose-accent-insensitive'

/** Combining Diacritical Marks block, the diacritics this preset ignores. */
const COMBINING_MARK = /^[\u0300-\u036f]$/
const COMBINING_MARKS = /[\u0300-\u036f]/g
/**
 * Optional combining marks, matched case-sensitively: MongoDB applies the `i` option, under which
 * U+0345 in this block also matches Greek iota (`ι`, `Ι`), so `ab` would match `aιb`.
 */
const OPTIONAL_MARKS = '(?-i:[\u0300-\u036f])*'
const LETTER = /^\p{L}$/u

/**
 * Longest pattern the preset builds, in UTF-8 bytes. MongoDB rejects regular expressions longer than
 * 32,764 bytes; the margin leaves room for handlers listed after this one. Longer searches keep the
 * default pattern.
 */
const MAX_PATTERN_BYTES = 16_384

/**
 * Base letter of a letter: its canonical decomposition without diacritics, lowercase. `undefined` when
 * that is not a single letter, such as for Hangul syllables or kana with a voicing mark, whose
 * decompositions use characters outside the Combining Diacritical Marks block.
 */
export const baseLetter = (text: string): string | undefined => {
  const base = text.normalize('NFD').replace(COMBINING_MARKS, '')

  if (!LETTER.test(base)) {
    return undefined
  }

  const lower = base.toLowerCase()

  return LETTER.test(lower) ? lower : base
}

/** Adds a letter and its single-code-point case variants to a character class. */
const addCaseVariants = (members: Set<string>, letter: string): void => {
  for (const variant of [letter, letter.toLowerCase(), letter.toUpperCase()]) {
    if (LETTER.test(variant)) {
      members.add(variant)
    }
  }
}

/**
 * Group matching any of the letters, each optionally followed by combining marks. The class holds
 * letters only, which are literal inside a character class, and is disjoint from the combining-mark
 * class after it, so matching stays linear. The non-capturing group makes a quantifier added by a
 * later handler apply to the whole letter.
 */
const letterGroup = (members: Set<string>): string =>
  `(?:[${[...members].join('')}]${OPTIONAL_MARKS})`

let groupsByBase: Map<string, string> | undefined

/**
 * Letter groups by base letter, built once from the runtime's Unicode data (about 50 ms), when the
 * preset is created, so no search pays for it:
 * every letter whose canonical decomposition differs from itself joins the group of its base letter,
 * together with the base letter and the case variants of both. Deriving the groups from Unicode,
 * rather than from a hand-written table, makes every letter with the same base match every other,
 * including singleton equivalents such as `Ω` (U+2126) and `Ω` (U+03A9).
 */
const getGroupsByBase = (): Map<string, string> => {
  if (groupsByBase) {
    return groupsByBase
  }

  const membersByBase = new Map<string, Set<string>>()

  for (let codePoint = 0; codePoint <= 0x10ffff; codePoint++) {
    if (codePoint >= 0xd800 && codePoint <= 0xdfff) {
      continue
    }

    const char = String.fromCodePoint(codePoint)

    if (!LETTER.test(char) || char.normalize('NFD') === char) {
      continue
    }

    const base = baseLetter(char)

    if (!base) {
      continue
    }

    let members = membersByBase.get(base)

    if (!members) {
      members = new Set()
      addCaseVariants(members, base)
      membersByBase.set(base, members)
    }

    addCaseVariants(members, char)
  }

  groupsByBase = new Map([...membersByBase].map(([base, members]) => [base, letterGroup(members)]))

  return groupsByBase
}

/**
 * Pattern for a typed letter, or `undefined` when it has no base letter. Combining marks typed after
 * the letter are left out: the group already accepts any of them. Only the letter is normalized, never
 * the marks, because canonical reordering of a long run of marks takes quadratic time.
 */
const letterPattern = (char: string): string | undefined => {
  const base = baseLetter(char)

  if (!base) {
    return undefined
  }

  const group = getGroupsByBase().get(base)

  if (group) {
    return group
  }

  // A letter without precomposed variants, such as `q`, still matches when stored with diacritics.
  const members = new Set<string>()
  addCaseVariants(members, base)
  addCaseVariants(members, char)

  return letterGroup(members)
}

/**
 * Makes MongoDB `contains`, `like`, and `not_like` comparisons accent-insensitive for `text` and
 * `textarea` fields: letters match when they have the same base letter once canonically decomposed
 * and stripped of combining diacritical marks (U+0300–U+036F), in any case, whether stored composed
 * or decomposed. So `cafe` matches `Café` and `CAFÉ`, and `ệ` matches `e`, `é` and `ẹ` + U+0302.
 *
 * The pattern is built from the search value, never by parsing a regular expression: each letter
 * becomes a group and every other character is escaped, so the input stays literal and every
 * character still matches itself. List this handler before any handler that changes the pattern;
 * handlers after it can add regular expression syntax around its letter groups.
 */
export const mongooseAccentInsensitive = (): MongooseOperatorHandler => {
  getGroupsByBase()

  return {
    name: HANDLER_NAME,
    fieldTypes: ['text', 'textarea'],
    operators: ['contains', 'like', 'not_like'],
    transformRegex: ({ pattern, value }) => {
      if (pattern !== escapeRegExp(value)) {
        throw new APIError(
          `Operator handler "${HANDLER_NAME}" must be listed before handlers that change the pattern.`,
        )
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

        result +=
          (LETTER.test(char) ? letterPattern(char) : undefined) ?? escapeRegExp(char + marks)
        index = next

        // A UTF-16 code unit takes at least one UTF-8 byte, so this stops early on long values.
        if (result.length > MAX_PATTERN_BYTES) {
          return pattern
        }
      }

      return new TextEncoder().encode(result).length > MAX_PATTERN_BYTES ? pattern : result
    },
  }
}
