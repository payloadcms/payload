import { isDeepStrictEqual } from 'node:util'

import type { ValidationFieldError } from '../../../errors/index.js'
import type { JsonObject, PayloadRequest, SelectIncludeType } from '../../../types/index.js'
import type { SanitizedCollectionConfig } from '../../config/types.js'

import { ValidationError } from '../../../errors/index.js'
import { fieldAffectsData } from '../../../fields/config/types.js'
import { deepCopyObjectSimple } from '../../../utilities/deepCopyObject.js'
import { deepMergeWithSourceArraysIgnoringUndefined } from '../../../utilities/deepMerge.js'
import { documentMatchingWhereExists } from '../../../utilities/documentMatchingWhereExists.js'
import { fieldValueExists } from '../../../utilities/fieldValueExists.js'
import { projectDataByLocale } from '../../../utilities/flattenDataByLocale.js'
import { getObjectDotNotation } from '../../../utilities/getObjectDotNotation.js'
import { traverseFields } from '../../../utilities/traverseFields.js'
import { unflatten } from '../../../utilities/unflatten.js'

type Args = {
  collection: SanitizedCollectionConfig
  data: JsonObject
  dataWithLocales: JsonObject
  id?: number | string
  /** Restricts cross-locale index probes when the caller validates each locale separately. */
  localesToValidate?: readonly string[]
  req: PayloadRequest
}

type UniqueFieldValue = {
  field: string
  value: unknown
} & Pick<ValidationFieldError, 'label' | 'path'>

export const validateUniqueConstraints = async ({
  id,
  collection,
  data,
  dataWithLocales,
  localesToValidate,
  req,
}: Args): Promise<void> => {
  const uniqueFieldValues: UniqueFieldValue[] = []

  traverseFields({
    callback: ({ field, parentPath, ref }) => {
      if (!fieldAffectsData(field) || !field.unique || !ref || typeof ref !== 'object') {
        return
      }

      const value = ref[field.name as keyof typeof ref]

      if (value === null || typeof value === 'undefined') {
        return
      }

      uniqueFieldValues.push({
        field: `${parentPath}${field.name}`,
        label: field.label || undefined,
        path: `${parentPath}${field.name}`,
        value,
      })
    },
    config: req.payload.config,
    fields: collection.fields,
    fillEmpty: false,
    ref: data,
  })

  const conflicts = await runUniqueChecks({
    check: async (uniqueFieldValue) => ({
      ...uniqueFieldValue,
      exists: await fieldValueExists({
        id,
        collection: collection.slug,
        field: uniqueFieldValue.field,
        locale: req.locale ?? undefined,
        overrideAccess: true,
        req,
        shouldUseTransaction: true,
        value: uniqueFieldValue.value,
      }),
    }),
    items: uniqueFieldValues,
    req,
  })
  const errors: ValidationFieldError[] = conflicts
    .filter(({ exists }) => exists)
    .map(({ label, path }) => ({
      label,
      message: req.t('error:valueMustBeUnique'),
      path,
    }))

  errors.push(
    ...(await getCompoundIndexErrors({
      id,
      collection,
      data,
      dataWithLocales,
      localesToValidate,
      req,
    })),
  )
  const deduplicatedErrors = [...new Map(errors.map((error) => [error.path, error])).values()]

  if (deduplicatedErrors.length > 0) {
    throw new ValidationError(
      {
        id,
        collection: collection.slug,
        errors: deduplicatedErrors,
        req,
      },
      req.t,
    )
  }
}

/** Promoting an existing row changes branch-scoped compound keys. Unscoped field keys already belong to that row. */
export async function getCompoundIndexErrors({
  id,
  collection,
  data,
  dataWithLocales,
  localesToValidate,
  localizedIndexesOnly = false,
  originalIndexValues,
  req,
}: {
  /** Omit when data is already the stored projection for the only locale being checked. */
  dataWithLocales?: JsonObject
  localizedIndexesOnly?: boolean
  originalIndexValues?: Map<string, unknown>
} & Omit<Args, 'dataWithLocales'>): Promise<ValidationFieldError[]> {
  const errors = new Map<string, ValidationFieldError>()
  const projectedLocales = new Map<string, JsonObject>()
  function indexDataForLocale(locale: string) {
    if (!dataWithLocales) {
      return data
    }
    const previous = projectedLocales.get(locale)
    if (previous) {
      return previous
    }
    const stored = projectDataByLocale({
      configBlockReferences: req.payload.config.blocks,
      docWithLocales: dataWithLocales,
      fields: collection.fields,
      locale,
    })
    projectedLocales.set(locale, stored)
    return stored
  }

  const uniqueCompoundIndexes = collection.sanitizedIndexes.filter(
    ({ fields, requireExists, unique }) =>
      unique &&
      (!localizedIndexesOnly ||
        [...fields, ...(requireExists ?? [])].some(({ pathHasLocalized }) => pathHasLocalized)),
  )
  const compoundIndexConflicts = await runUniqueChecks({
    check: async (index) => {
      // Core performs uniqueness validation, and the adapter contract has no index-membership check.
      // Match MongoDB's requireExists filters here; SQL adapters ignore this option. Payload's
      // `exists` query operator cannot express these filters because it excludes explicit nulls.
      const requiredFields = req.payload.db.name === 'mongoose' ? (index.requireExists ?? []) : []

      const localization = req.payload.config.localization
      const hasLocalizedPartialIndex = Boolean(
        requiredFields.length &&
        localization &&
        [...index.fields, ...requiredFields].some(({ pathHasLocalized }) => pathHasLocalized),
      )
      const locales =
        hasLocalizedPartialIndex && localization
          ? (localesToValidate ?? localization.localeCodes)
          : [req.locale ?? undefined]

      // A shared key update also changes indexes for locales outside the validation request.
      for (const locale of locales) {
        const indexData = hasLocalizedPartialIndex && locale ? indexDataForLocale(locale) : data

        const submitted =
          hasLocalizedPartialIndex && localizedIndexesOnly && dataWithLocales ? data : undefined
        if (
          requiredFields.some(({ path }) => {
            const segments = path.split('.')
            if (!submitted) {
              return !fieldPathExists({ data: indexData, segments })
            }
            const field = readIndexPath({ data: indexData, segments, submitted })
            // The candidate read can expose an empty container for an absent stored field.
            if (
              originalIndexValues?.has(path) &&
              isDeepStrictEqual(originalIndexValues.get(path), field.value)
            ) {
              return !fieldPathExists({ data: indexData, segments })
            }
            return !field.exists
          })
        ) {
          continue
        }

        const values = index.fields.map(({ path }) => ({
          path,
          value: submitted
            ? readIndexPath({ data: indexData, segments: path.split('.'), submitted }).value
            : getObjectDotNotation(indexData, path),
        }))

        if (
          !requiredFields.length &&
          values.some(({ value }) => value === null || typeof value === 'undefined')
        ) {
          continue
        }

        const where = {
          and: values.map(({ path, value }) => ({ [path]: { equals: value ?? null } })),
        }
        let exists: boolean

        const shouldReadRawCandidates =
          requiredFields.length > 0 &&
          (values.some(({ value }) => value == null) ||
            requiredFields.some(({ path }) => !index.fields.some((field) => field.path === path)))

        if (shouldReadRawCandidates) {
          // Payload's `exists` operator excludes null, while MongoDB partial indexes include it.
          // Raw candidates preserve the distinction between a stored null and an absent field.
          const requiredPaths = requiredFields.map((field) =>
            field.pathHasLocalized && localization && locale
              ? field.localizedPath.replaceAll('<locale>', locale)
              : field.path,
          )
          const select: SelectIncludeType = unflatten(
            Object.fromEntries([['id', true], ...requiredFields.map(({ path }) => [path, true])]),
            { object: true },
          )

          const { docs } = await req.payload.db.find({
            collection: collection.slug,
            limit: 0,
            locale,
            pagination: false,
            req,
            select,
            where,
          })

          exists = docs.some(
            (doc) =>
              doc.id !== id &&
              requiredPaths.every((path) =>
                fieldPathExists({ data: doc, segments: path.split('.') }),
              ),
          )
        } else {
          exists = await documentMatchingWhereExists({
            id,
            collection: collection.slug,
            locale,
            overrideAccess: true,
            req,
            shouldUseTransaction: true,
            where,
          })
        }

        if (exists) {
          return index
        }
      }

      return null
    },
    items: uniqueCompoundIndexes,
    req,
  })

  for (const index of compoundIndexConflicts) {
    if (!index) {
      continue
    }

    for (const { field, path } of index.fields) {
      errors.set(path, {
        label: field.label || undefined,
        message: req.t('error:valueMustBeUnique'),
        path,
      })
    }
  }

  return [...errors.values()]
}

/**
 * Preserve the public values of MongoDB existence filters before a replacement can edit them.
 * The candidate read can supply {} or [] for a field that is absent in storage.
 */
export function getOriginalPartialIndexValues({
  collection,
  data,
}: {
  collection: SanitizedCollectionConfig
  data: JsonObject
}): Map<string, unknown> | undefined {
  let values: Map<string, unknown> | undefined
  for (const { fields, requireExists, unique } of collection.sanitizedIndexes) {
    if (
      !unique ||
      !requireExists?.length ||
      ![...fields, ...requireExists].some(({ pathHasLocalized }) => pathHasLocalized)
    ) {
      continue
    }
    values ??= new Map()
    for (const { path } of requireExists) {
      if (!values.has(path)) {
        values.set(
          path,
          deepCopyObjectSimple(readIndexPath({ data, segments: path.split('.') }).value),
        )
      }
    }
  }
  return values
}

/** Read one index path as a partial update: objects merge, arrays replace, and undefined is omitted. */
function readIndexPath({
  data,
  segments,
  submitted,
}: {
  data: unknown
  segments: string[]
  submitted?: unknown
}): { exists: boolean; value: unknown } {
  const value = submitted === undefined ? data : submitted
  if (!segments.length) {
    if (isIndexObject(data) && isIndexObject(submitted)) {
      return { exists: true, value: deepMergeWithSourceArraysIgnoringUndefined(data, submitted) }
    }
    return { exists: value !== undefined, value }
  }
  if (Array.isArray(value)) {
    const rows = value.map((row) => readIndexPath({ data: row, segments }))
    return { exists: rows.some(({ exists }) => exists), value: rows.map(({ value }) => value) }
  }
  if (value == null || typeof value !== 'object') {
    return { exists: false, value: undefined }
  }
  const [key, ...rest] = segments
  return readIndexPath({
    data:
      data && typeof data === 'object' && Object.hasOwn(data, key!)
        ? (data as JsonObject)[key!]
        : undefined,
    segments: rest,
    submitted:
      submitted && typeof submitted === 'object' && Object.hasOwn(submitted, key!)
        ? (submitted as JsonObject)[key!]
        : undefined,
  })
}

function isIndexObject(value: unknown): value is JsonObject {
  return Boolean(
    value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype,
  )
}

/** Checks whether a dotted field path exists, traversing array rows and counting null as present. */
function fieldPathExists({ data, segments }: { data: unknown; segments: string[] }): boolean {
  if (!segments.length) {
    return data !== undefined
  }

  if (Array.isArray(data)) {
    return data.some((row) => fieldPathExists({ data: row, segments }))
  }

  const [segment, ...remainingSegments] = segments

  return (
    data !== null &&
    typeof data === 'object' &&
    Object.hasOwn(data, segment!) &&
    fieldPathExists({
      data: (data as Record<string, unknown>)[segment!],
      segments: remainingSegments,
    })
  )
}

async function runUniqueChecks<TItem, TResult>({
  check,
  items,
  req,
}: {
  check: (item: TItem) => Promise<TResult>
  items: TItem[]
  req: PayloadRequest
}): Promise<TResult[]> {
  if (!req.transactionID) {
    return Promise.all(items.map(check))
  }

  // MongoDB does not support concurrent operations on the same transaction session.
  const results: TResult[] = []

  for (const item of items) {
    results.push(await check(item))
  }

  return results
}
