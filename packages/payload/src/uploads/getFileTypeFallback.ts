import {
  getFileExtension,
  getMimeTypeEssence,
  getSanitizedUploadFilename,
} from './getFileTypeIdentity.js'

type ReturnType = {
  ext: string
  mime: string
}

const extensionMap: {
  [ext: string]: string
} = {
  css: 'text/css',
  csv: 'text/csv',
  htm: 'text/html',
  html: 'text/html',
  js: 'application/javascript',
  json: 'application/json',
  md: 'text/markdown',
  pdf: 'application/pdf',
  svg: 'image/svg+xml',
  xhtml: 'application/xhtml+xml',
  xml: 'application/xml',
  yml: 'application/x-yaml',
}

export const getFileTypeFallback = (path: string): ReturnType => {
  const ext = getFileExtension(getSanitizedUploadFilename(path)).toLowerCase() || 'txt'

  return {
    ext,
    mime: extensionMap[ext] || 'text/plain',
  }
}

/**
 * The extension for a text-like MIME type that `file-type` cannot find from the bytes, such as
 * `image/svg+xml`. Returns `undefined` for a type that is not in the map. When a type has more
 * than one extension, the last one in the map wins, so `text/html` gives `html`, not `htm`.
 */
export const getFallbackExtension = ({ mimeType }: { mimeType: string }): string | undefined => {
  const mimeTypeEssence = getMimeTypeEssence(mimeType)

  return Object.keys(extensionMap)
    .reverse()
    .find((ext) => extensionMap[ext] === mimeTypeEssence)
}
