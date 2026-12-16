import type { PayloadRequest } from '../../types/index.js'

export const markHistoricalFileURLs = <T extends Record<string, unknown>>({
  collectionSlug,
  doc,
  req,
  versionID,
}: {
  collectionSlug: string
  doc: T
  req: PayloadRequest
  versionID: number | string
}): T => {
  const serverURL = req.payload.config.serverURL
  const apiRoute = req.payload.config.routes.api
  const filePath = `${apiRoute}/${collectionSlug}/file/`
  const mark = (value: unknown): unknown => {
    if (typeof value !== 'string') {
      return value
    }
    if (!value.startsWith('/') && !(serverURL && value.startsWith(serverURL))) {
      return value
    }

    const url = new URL(value, serverURL || 'http://payload.local')

    if (!url.pathname.startsWith(filePath) || url.searchParams.has('version')) {
      return value
    }

    return `${value}${value.includes('?') ? '&' : '?'}version=${encodeURIComponent(String(versionID))}`
  }

  const mapObject = (value: unknown, transform: (entry: unknown) => unknown): unknown =>
    value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, transform(entry)]))
      : value

  const markEntry = (entry: unknown): unknown =>
    entry && typeof entry === 'object' && 'url' in entry
      ? { ...entry, url: mark(entry.url) }
      : entry

  const localized =
    req.locale === 'all' && req.payload.collections[collectionSlug]?.config.upload?.localized
  const marked: Record<string, unknown> = { ...doc }
  const markFields = {
    original: markEntry,
    thumbnailURL: mark,
    url: mark,
    variants: (value: unknown) => mapObject(value, markEntry),
  }
  for (const [field, transform] of Object.entries(markFields)) {
    if (field in doc) {
      marked[field] = localized ? mapObject(doc[field], transform) : transform(doc[field])
    }
  }
  return marked as T
}
