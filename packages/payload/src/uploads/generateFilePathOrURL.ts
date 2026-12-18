import * as qs from 'qs-esm'

import type { Config } from '../config/types.js'

import { formatAdminURL } from '../utilities/formatAdminURL.js'
import { fileSelectionParams } from './fileSelectionParams.js'

/**
 * Generates a file path or URL based on the provided parameters.
 *
 * If urlOrPath is an external URL, it returns it as is.
 * If a filename is provided, it constructs a URL using the collection slug and API route.
 * If neither condition is met, it returns null.
 *
 * If you set relative to true, the returned URL will be relative to the serverURL (unless external).
 * With `isOriginal`, a generated URL asks for the original with `?original=true`.
 */
export function generateFilePathOrURL({
  collectionSlug,
  config,
  filename,
  isOriginal,
  relative,
  requestTimeVariant,
  serverURL,
  urlOrPath,
}: {
  collectionSlug: string
  config: Pick<Config, 'routes' | 'serverURL'>
  filename?: string
  isOriginal?: boolean
  relative: boolean
  requestTimeVariant?: string
  serverURL?: string
  urlOrPath: string | undefined
}): null | string {
  if (urlOrPath) {
    if (!urlOrPath.startsWith('/') && (!serverURL || !urlOrPath.startsWith(serverURL))) {
      // external url
      return urlOrPath
    }
  }

  if (filename) {
    const query =
      isOriginal || requestTimeVariant
        ? qs.stringify(
            {
              [fileSelectionParams.original]: isOriginal || undefined,
              [fileSelectionParams.requestTimeVariant]: requestTimeVariant,
            },
            { addQueryPrefix: true },
          )
        : ''
    return formatAdminURL({
      apiRoute: config.routes?.api || '',
      path: `/${collectionSlug}/file/${encodeURIComponent(filename)}${query}`,
      relative,
      serverURL: config.serverURL,
    })
  }

  return null
}
