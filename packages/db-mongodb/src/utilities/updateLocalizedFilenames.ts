import type { QueryOptions, UpdateQuery } from 'mongoose'

import type { CollectionModel } from '../types.js'

import {
  filenameIndexPath,
  getLocalizedFilenames,
  indexedFilenameSchemas,
} from '../models/localizedFilenameIndex.js'

type Filename = Record<string, null | string>
type Update = UpdateQuery<Record<string, unknown>>
type Filter = Record<string, unknown>

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

// MongoDB copies equality fields from an upsert filter into the inserted document.
function getInsertFilenames({
  filename = {},
  filter,
}: {
  filename?: Filename
  filter: Filter
}): Filename {
  for (const [path, match] of Object.entries(filter)) {
    if (Array.isArray(match) && (path === '$and' || (path === '$or' && match.length === 1))) {
      for (const clause of match) {
        if (isObject(clause)) {
          getInsertFilenames({ filename, filter: clause })
        }
      }
    }
    const value = isObject(match) && '$eq' in match ? match.$eq : match
    if (path.startsWith('filename.') && typeof value === 'string') {
      filename[path.slice('filename.'.length)] = value
    }
  }
  return filename
}

/**
 * A complete filename map can update its index in the original MongoDB command. A dotted
 * update needs the other locales on each matching document. Include that snapshot in the
 * write filter so a concurrent edit cannot leave the index out of date.
 */
export async function updateLocalizedFilenames({
  many,
  Model,
  options,
  query,
  update,
}: {
  many: boolean
  Model: CollectionModel
  options: QueryOptions
  query: Filter
  update: Update
}): Promise<{ result: unknown } | { update: Update }> {
  if (!indexedFilenameSchemas.has(Model.schema)) {
    return { update }
  }

  const changes: { locale: string; operator: string; value: unknown }[] = []
  const readChanges = ({
    fields,
    operator,
  }: {
    fields: Record<string, unknown>
    operator: string
  }) => {
    for (const [path, value] of Object.entries(fields)) {
      if (path === filenameIndexPath || path.startsWith(filenameIndexPath + '.')) {
        throw new Error(`Cannot set the internal filename index "${filenameIndexPath}".`)
      }
      if (path === 'filename' || path.startsWith('filename.')) {
        if (value === undefined || !Model.schema.path(path)) {
          continue
        }
        if (!['$set', '$setOnInsert', '$unset'].includes(operator)) {
          throw new Error(`Cannot apply ${operator} to the localized filename.`)
        }
        changes.push({
          locale: path.slice('filename.'.length),
          operator,
          value: operator === '$unset' ? undefined : Model.schema.path(path).cast(value),
        })
      }
    }
  }
  readChanges({ fields: update, operator: '$set' })
  for (const [operator, fields] of Object.entries(update)) {
    if (operator.startsWith('$') && isObject(fields)) {
      readChanges({ fields, operator })
    }
  }
  const insertFilenames = options.upsert
    ? getInsertFilenames({ filter: Model.findOne(query, null, options).cast() })
    : {}
  if (!changes.length && !Object.keys(insertFilenames).length) {
    return { update }
  }

  const completeMap = changes.find((change) => !change.locale)
  if (completeMap) {
    const { operator, value } = completeMap
    // Mongoose casts the whole map to a subdocument before sending it to MongoDB.
    const filename =
      isObject(value) && typeof value.toObject === 'function' ? value.toObject() : value
    const indexedNames = operator === '$unset' ? 1 : getLocalizedFilenames({ filename })
    return {
      update: { ...update, [operator]: { ...update[operator], [filenameIndexPath]: indexedNames } },
    }
  }

  const projection = { _id: 1, filename: 1 }
  const readOptions = {
    ...(options.collation && { collation: options.collation }),
    ...(options.hint && { hint: options.hint }),
    ...(options.maxTimeMS !== undefined && { maxTimeMS: options.maxTimeMS }),
    session: options.session,
    sort: options.sort,
  }
  const writeOne = async ({ allowInsert, filter }: { allowInsert: boolean; filter: Filter }) => {
    for (;;) {
      const doc = await Model.findOne(filter, projection, readOptions).lean<{
        _id: unknown
        filename?: Filename | null
      }>()
      if (!doc && !allowInsert) {
        return null
      }

      const filename = { ...(doc ? doc.filename : insertFilenames) }
      for (const { locale, operator, value } of changes) {
        if (operator === '$setOnInsert' && doc) {
          continue
        }
        if (operator === '$unset' || value == null) {
          delete filename[locale]
        } else if (typeof value === 'string') {
          filename[locale] = value
        }
      }

      // Compare locale/value pairs, including missing locales, regardless of BSON field order.
      const guard = doc
        ? {
            _id: doc._id,
            $expr: {
              $setEquals: [
                { $objectToArray: { $ifNull: ['$filename', {}] } },
                { $literal: Object.entries(doc.filename ?? {}).map(([k, v]) => ({ k, v })) },
              ],
            },
          }
        : { _id: { $exists: false } }
      const guardedQuery = { $and: [filter, guard] }
      const indexedUpdate = {
        ...update,
        $set: { ...update.$set, [filenameIndexPath]: getLocalizedFilenames({ filename }) },
      }
      try {
        const result = await Model.findOneAndUpdate(guardedQuery, indexedUpdate, {
          ...options,
          lean: true,
          returnDocument: 'after',
          upsert: !doc && allowInsert,
        })
        if (result) {
          return result
        }
      } catch (error) {
        // Another upsert inserted the matching document after our read.
        if (
          doc ||
          options.session ||
          !isObject(error) ||
          error.code !== 11000 ||
          !(await Model.findOne(filter, { _id: 1 }, readOptions).lean())
        ) {
          throw error
        }
      }
    }
  }

  if (!many) {
    return {
      result: await writeOne({ allowInsert: Boolean(options.upsert), filter: query }),
    }
  }
  let matched = false
  for await (const doc of Model.find(query, { _id: 1 }, readOptions)
    .sort({ _id: 1 })
    .lean()
    .cursor()) {
    matched = true
    await writeOne({ allowInsert: false, filter: { $and: [query, { _id: doc._id }] } })
  }
  if (!matched && options.upsert) {
    await writeOne({ allowInsert: true, filter: query })
  }
  return { result: undefined }
}
