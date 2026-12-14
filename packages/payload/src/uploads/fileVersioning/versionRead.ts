import type { Collection, SanitizedCollectionConfig } from '../../collections/config/types.js'
import type { JsonObject, PayloadRequest, SelectType } from '../../types/index.js'

import { getSelectMode } from '../../utilities/getSelectMode.js'
import { isolateObjectProperty } from '../../utilities/isolateObjectProperty.js'
import { checkFileAccess } from '../checkFileAccess.js'
import { getFileLocales, getFileReadSelect } from '../localizedFile.js'

/** Storage access needs the parent and anchor even if the response selects other fields. */
export function getVersionFileSelect({
  collection,
  overrideAccess,
  select,
}: {
  collection: SanitizedCollectionConfig
  overrideAccess?: boolean
  select?: SelectType
}): SelectType | undefined {
  if (!collection.upload?.localized || !select) {
    return select
  }
  const include = getSelectMode(select) === 'include'
  const expanded = { ...select }
  if (typeof select.version === 'object') {
    const fileSelect = getFileReadSelect({ collection, select: select.version })
    if (fileSelect) {
      expanded.version = fileSelect
    } else if (include) {
      expanded.version = true
    } else {
      delete expanded.version
    }
  }
  if (!overrideAccess) {
    if (include) {
      expanded.parent = true
      if (expanded.version !== true) {
        expanded.version = {
          ...(typeof expanded.version === 'object' ? expanded.version : {}),
          filename: true,
        }
      }
    } else {
      delete expanded.parent
      if (expanded.version === false) {
        delete expanded.version
      } else if (typeof expanded.version === 'object') {
        delete expanded.version.filename
      }
    }
  }
  return Object.keys(expanded).length ? expanded : undefined
}

export async function checkVersionFileAccess({
  collection,
  req,
  row,
  select,
}: {
  collection: Collection
  req: PayloadRequest
  row: { parent: number | string; version: JsonObject }
  select?: SelectType
}) {
  const filename = row.version?.filename
  const localized = collection.config.upload.localized
  if (!localized || typeof filename === 'string') {
    await checkFileAccess({
      collection,
      documentID: row.parent,
      filename: typeof filename === 'string' ? filename : '',
      req,
    })
  } else {
    const available = getFileLocales({ collection: collection.config, doc: row.version ?? {} })
    const fallback = Array.isArray(req.fallbackLocale) ? req.fallbackLocale : [req.fallbackLocale]
    const first = [req.locale, ...fallback].find(
      (code) => typeof code === 'string' && available.includes(code),
    )
    const locales = req.locale === 'all' && available.length ? available : [first || req.locale]
    for (const locale of locales) {
      const owner = isolateObjectProperty(req, 'locale')
      owner.locale = locale
      await checkFileAccess({
        collection,
        documentID: row.parent,
        filename: (locale && filename?.[locale]) || '',
        req: owner,
      })
    }
  }
  if (localized && select) {
    const include = getSelectMode(select) === 'include'
    if (include ? !select.parent : select.parent === false) {
      delete (row as Partial<typeof row>).parent
    }
    if (include ? !select.version : select.version === false) {
      row.version = {}
    }
  }
}
