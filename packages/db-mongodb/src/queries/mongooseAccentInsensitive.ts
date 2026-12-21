import type { MongooseOperatorHandler } from '../types.js'

/** Combining diacritical marks, which follow the base letter in decomposed (NFD) text. */
const COMBINING_MARK = /^[\u0300-\u036f]$/
const COMBINING_MARKS = /[\u0300-\u036f]/g
const LETTER = /^\p{L}$/u
/** Characters of inline options and group kinds after `(?`, as in `(?i-m:` or `(?^:`. */
const GROUP_OPTION = /^[\p{L}^-]$/u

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
 * Pattern for one literal character. A letter that has accented variants, or that is a base letter
 * plus diacritics, becomes a group matching the letter itself, its case variants, its base letter
 * and the listed variants, each optionally followed by combining marks. Anything else stays as is.
 *
 * The class holds letters only, which are literal inside a character class, and is disjoint from the
 * combining-mark class after it, so matching stays linear. The non-capturing group keeps a quantifier
 * that an earlier handler placed after the letter applying to the whole letter.
 */
const expandCharacter = (char: string): string => {
  if (!LETTER.test(char)) {
    return char
  }

  const base = char.normalize('NFD').replace(COMBINING_MARKS, '').toLowerCase()
  const variants = VARIANTS[base]

  if (!variants && (base === char.toLowerCase() || !LETTER.test(base))) {
    return char
  }

  const members = new Set<string>()

  for (const variant of variants ?? base) {
    addCaseVariants(members, variant)
  }
  // The letter itself and its composed equivalent, such as `ά` (U+1F71) and `ά` (U+03AC).
  addCaseVariants(members, char)
  addCaseVariants(members, char.normalize('NFC'))

  return `(?:[${[...members].join('')}][\u0300-\u036f]*)`
}

/**
 * Expands a run of literal text. A letter followed by combining marks is read as the letter they
 * compose, so a search typed decomposed (NFD) behaves like the composed one. Other characters,
 * including letters NFC would map to a different code point, are kept as typed, so each still
 * matches itself.
 */
const expandLiteralText = (text: string): string => {
  const chars = [...text]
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

    const composed = marks ? (char + marks).normalize('NFC') : char
    const letter = [...composed].length === 1 ? composed : char
    const expanded = expandCharacter(letter)

    // The group already allows combining marks after the letter; otherwise keep the text as typed.
    result += expanded === letter ? char + marks : expanded
    index = next
  }

  return result
}

/** Index just past the first `terminator` at or after `from`, or the end of the pattern. */
const indexAfter = (pattern: string, from: number, terminator: string): number => {
  const found = pattern.indexOf(terminator, from)
  return found === -1 ? pattern.length : found + terminator.length
}

/** End of the escape sequence whose backslash is at `start`. */
const escapeEnd = (pattern: string, start: number): number => {
  const escaped = pattern[start + 1] ?? ''

  // Quoted literal text: `\Q...\E`, or to the end of the pattern.
  if (escaped === 'Q') {
    return indexAfter(pattern, start + 2, '\\E')
  }

  // Control character: `\cA`.
  if (escaped === 'c') {
    return Math.min(start + 3, pattern.length)
  }

  // Hexadecimal character code without braces: `\xAB`.
  if (escaped === 'x' && pattern[start + 2] !== '{') {
    const digits = /^[\da-f]{0,2}/i.exec(pattern.slice(start + 2, start + 4))![0]
    return start + 2 + digits.length
  }

  // `\p{L}`, `\x{2F}`, `\g{1}`, `\k<name>`, `\k'name'` and similar take an argument.
  if (LETTER.test(escaped)) {
    const opener = pattern[start + 2]
    const closer = opener === '{' ? '}' : opener === '<' ? '>' : opener === "'" ? "'" : undefined

    if (closer) {
      return indexAfter(pattern, start + 3, closer)
    }
  }

  return Math.min(start + 2, pattern.length)
}

/** End of the character class that opens at `start`. */
const characterClassEnd = (pattern: string, start: number): number => {
  let index = start + 1

  if (pattern[index] === '^') {
    index++
  }
  // A `]` right after the opening bracket is a member, not the end.
  if (pattern[index] === ']') {
    index++
  }

  while (index < pattern.length && pattern[index] !== ']') {
    if (pattern[index] === '\\') {
      index += 2
    } else if (pattern.startsWith('[:', index)) {
      // POSIX class such as `[:alpha:]`.
      index = indexAfter(pattern, index + 2, ':]')
    } else {
      index++
    }
  }

  return Math.min(index + 1, pattern.length)
}

/** End of the syntax that opens a group at `start`, before the group's own content. */
const groupOpeningEnd = (pattern: string, start: number): number => {
  // Backtracking verbs and start-of-pattern options: `(*SKIP)`, `(*UTF)`.
  if (pattern[start + 1] === '*') {
    return indexAfter(pattern, start + 2, ')')
  }

  const index = start + 2
  const next = pattern.slice(index, index + 2)

  // Comments `(?#...)` and conditions `(?(1)`, `(?(<name>)`, `(?(R)`.
  if (next[0] === '#' || next[0] === '(') {
    return indexAfter(pattern, index, ')')
  }
  // Lookbehind: `(?<=` and `(?<!`.
  if (next === '<=' || next === '<!') {
    return index + 2
  }
  // Named groups and references: `(?<name>`, `(?'name'`, `(?P<name>`, `(?P=name)`, `(?P>name)`.
  if (next[0] === '<') {
    return indexAfter(pattern, index + 1, '>')
  }
  if (next[0] === "'") {
    return indexAfter(pattern, index + 1, "'")
  }
  if (next === 'P<') {
    return indexAfter(pattern, index + 2, '>')
  }
  if (next === 'P=' || next === 'P>' || next[0] === '&') {
    return indexAfter(pattern, index + 1, ')')
  }

  // Inline options (`(?i)`, `(?i-m:`, `(?^:`) and plain group kinds (`(?:`, `(?=`, `(?>`, `(?|`).
  let end = index
  while (end < pattern.length && GROUP_OPTION.test(pattern[end]!)) {
    end++
  }

  return end
}

/**
 * End of the regular expression syntax token at `index`, or `undefined` when the character there is
 * literal text. Only escapes, character classes and group openings can contain letters that are not
 * literal text, so those are the only tokens recognized.
 */
const syntaxTokenEnd = (pattern: string, index: number): number | undefined => {
  switch (pattern[index]) {
    case '(':
      return pattern[index + 1] === '?' || pattern[index + 1] === '*'
        ? groupOpeningEnd(pattern, index)
        : undefined
    case '[':
      return characterClassEnd(pattern, index)
    case '\\':
      return escapeEnd(pattern, index)
    default:
      return undefined
  }
}

/**
 * Makes MongoDB `contains`, `like`, and `not_like` comparisons accent-insensitive for `text` and
 * `textarea` fields, so `cafe` matches `Café` and `CAFÉ`, and text stored decomposed (NFD).
 *
 * Only literal letters change. Escapes, quoted text, character classes and group syntax, whether
 * from `escapeRegExp` or from an earlier handler, are kept as they are, so the user's input stays
 * literal and earlier transforms keep their meaning. Every letter still matches itself.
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
    let literalStart = 0
    let index = 0

    while (index < pattern.length) {
      const tokenEnd = syntaxTokenEnd(pattern, index)

      if (tokenEnd === undefined) {
        index++
        continue
      }

      result +=
        expandLiteralText(pattern.slice(literalStart, index)) + pattern.slice(index, tokenEnd)
      index = tokenEnd
      literalStart = tokenEnd
    }

    return result + expandLiteralText(pattern.slice(literalStart))
  },
})
