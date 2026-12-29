/**
 * Encodes a caller-supplied value (collection or global slug, document ID, token) as exactly one
 * segment of a REST path, so characters such as `/`, `?` and `#` can't point the request at a
 * different endpoint or add query parameters.
 *
 * `.` and `..` are rejected outright: URL parsers resolve them as dot segments even when they are
 * percent-encoded.
 */
export const encodePathSegment = ({ segment }: { segment: number | string }): string => {
  const value = String(segment)

  if (value === '' || value === '.' || value === '..') {
    throw new Error(`Invalid path segment "${value}" passed to the Payload SDK.`)
  }

  return encodeURIComponent(value)
}

/**
 * Whether the path part of a request path (before any `?` or `#`) contains a `.` or `..` segment.
 * URL parsers drop tabs and newlines and treat `\` as `/` in http(s) URLs, so this does too.
 */
export const hasDotSegment = ({ path }: { path: string }): boolean => {
  const normalizedPath = path.replaceAll(/[\t\n\r]/g, '').replaceAll('\\', '/')
  const pathname = normalizedPath.split(/[?#]/, 1)[0] ?? ''

  return pathname.split('/').some(isDotSegment)
}

const isDotSegment = (segment: string): boolean => {
  const decodedSegment = segment.replaceAll(/%2e/gi, '.')

  return decodedSegment === '.' || decodedSegment === '..'
}
