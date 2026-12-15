import type { SanitizedCollectionConfig } from '../collections/config/types.js'
import type { FlattenedField } from '../fields/config/types.js'
import type { JsonObject, PayloadRequest, SelectType } from '../types/index.js'

import { APIError } from '../errors/APIError.js'
import { getSelectMode } from '../utilities/getSelectMode.js'

export const coreFileFields = [
  '_objectKey',
  '_stored',
  '_transforms',
  'filename',
  'filesize',
  'focalX',
  'focalY',
  'height',
  'mimeType',
  'original',
  'thumbnailURL',
  'url',
  'variants',
  'width',
]

const fieldNamesByCollection = new WeakMap<SanitizedCollectionConfig, ReadonlySet<string>>()

export function getFileFieldNames(collection: SanitizedCollectionConfig): ReadonlySet<string> {
  let names = fieldNamesByCollection.get(collection)
  if (!names) {
    names = new Set([...coreFileFields, ...(collection.upload.fileSpecificFields ?? [])])
    fieldNamesByCollection.set(collection, names)
  }
  return names
}

type FileDocument = { collection: SanitizedCollectionConfig; doc: JsonObject }

/** Explicitly clear missing members, including columns of SQL groups and previous image variants. */
export function completeFileData({
  collection,
  file,
}: {
  collection: SanitizedCollectionConfig
  file: JsonObject
}): JsonObject {
  function valueForField(field: FlattenedField, data: JsonObject): unknown {
    const value = data[field.name]
    if (field.type === 'group') {
      return Object.fromEntries(
        field.flattenedFields.map((child) => [child.name, valueForField(child, value ?? {})]),
      )
    }
    return value ?? null
  }
  const fields = getFileFieldNames(collection)
  return Object.fromEntries(
    collection.flattenedFields
      .filter((field) => fields.has(field.name))
      .map((field) => [field.name, valueForField(field, file)]),
  )
}

export function getFileLocales({ doc }: FileDocument): string[] {
  if (!doc.filename || typeof doc.filename !== 'object') {
    return []
  }
  return Object.entries(doc.filename ?? {}).flatMap(([locale, filename]) =>
    hasFilename(filename) ? [locale] : [],
  )
}

function hasFilename(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0
}

export function getExactFileDocument({
  collection,
  doc,
  locale,
}: { locale: string } & FileDocument): JsonObject {
  if (!collection.upload.localized || typeof doc.filename === 'string') {
    return doc
  }
  const file = { ...doc }
  const hasFile = hasFilename(doc.filename?.[locale])
  for (const name of getFileFieldNames(collection)) {
    if (name in doc) {
      file[name] = hasFile ? (doc[name]?.[locale] ?? undefined) : undefined
    }
  }
  return file
}

/** Replace the complete file of one locale on a raw document, preserving shared fields. */
export function setFileLocale({
  collection,
  doc,
  file,
  locale,
}: { file: JsonObject; locale: string } & FileDocument): JsonObject {
  const result = { ...doc }
  for (const name of getFileFieldNames(collection)) {
    if (name in file || name in doc) {
      result[name] = { ...doc[name], [locale]: file[name] ?? null }
    }
  }
  return result
}

export function requireFileLocale({
  collection,
  req,
}: {
  collection: SanitizedCollectionConfig
  req: PayloadRequest
}): string {
  const { localization } = req.payload.config
  const locale = req.locale
  const requestedLocale = req.searchParams?.get('locale')
  if (
    !locale ||
    !localization ||
    !localization.localeCodes.includes(locale) ||
    (requestedLocale != null && !localization.localeCodes.includes(requestedLocale))
  ) {
    throw new APIError(
      req.t('error:invalidRequestArgs', { args: `${collection.slug}.locale` }),
      400,
    )
  }
  return locale
}

/** File hooks need the complete selected file, even when only its URL or thumbnail is requested. */
export function getFileReadSelect({
  collection,
  select,
}: {
  collection: SanitizedCollectionConfig
  select?: SelectType
}): SelectType | undefined {
  if (!collection.upload?.localized || !select) {
    return select
  }
  const include = getSelectMode(select) === 'include'
  if (
    typeof collection.upload.adminThumbnail === 'function' &&
    (include ? select.thumbnailURL : select.thumbnailURL !== false)
  ) {
    return undefined
  }
  const fields = getFileFieldNames(collection)
  if (include) {
    const selected = collection.flattenedFields.filter(
      (field) => fields.has(field.name) && select[field.name],
    )
    if (!selected.length) {
      return select
    }
    // Plain scalar columns only need the filename to choose the owning fallback locale.
    const needsFile = selected.some(
      (field) =>
        field.type === 'group' ||
        field.access?.read ||
        ('hooks' in field && field.hooks?.afterRead?.length),
    )
    if (!needsFile) {
      return { ...select, filename: true }
    }
  }
  const result = { ...select }
  for (const field of collection.flattenedFields) {
    // URL hooks also need the storage prefix, which is shared across file locales.
    if (fields.has(field.name) || field.name === 'prefix') {
      if (include) {
        result[field.name] = true
      } else {
        delete result[field.name]
      }
    }
  }
  return Object.keys(result).length ? result : undefined
}
