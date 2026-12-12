import type { Schema } from 'mongoose'
import type { SanitizedCollectionConfig } from 'payload'

import { InvalidConfiguration } from 'payload'

export const filenameIndexPath = '_localizedFilenames'
export const indexedFilenameSchemas = new WeakSet<Schema>()

// Both the migration and MongoDB's collection validator derive the same multikey entries.
export const filenameIndexValues = {
  $map: {
    as: 'entry',
    in: '$$entry.v',
    input: {
      $filter: {
        as: 'entry',
        cond: { $eq: [{ $type: '$$entry.v' }, 'string'] },
        input: { $objectToArray: { $ifNull: ['$filename', {}] } },
      },
    },
  },
}
export const filenameIndexValidator = {
  $expr: { $setEquals: [{ $ifNull: [`$${filenameIndexPath}`, []] }, filenameIndexValues] },
}

export function addLocalizedFilenameIndex({
  collection,
  schema,
}: {
  collection: SanitizedCollectionConfig
  schema: Schema
}) {
  const { filenameCompoundIndex: fields, localized } = collection.upload
  const filename = collection.flattenedFields.find((field) => field.name === 'filename')
  if (!localized || !filename?.localized) {
    return
  }

  const withPrefix = fields?.includes('prefix')
  if (
    fields
      ? !fields.includes('filename') ||
        fields.some((name) => name !== 'filename' && name !== 'prefix') ||
        (withPrefix &&
          collection.flattenedFields.some((field) => field.name === 'prefix' && field.localized))
      : !filename.unique
  ) {
    return
  }
  if (schema.path(filenameIndexPath)) {
    throw new InvalidConfiguration(
      `Field "${filenameIndexPath}" in "${collection.slug}" is reserved for its localized filename index.`,
    )
  }
  schema.add({ [filenameIndexPath]: { type: [String], default: undefined, select: false } })
  indexedFilenameSchemas.add(schema)
  const options = schema.get('collectionOptions') ?? {}
  schema.set('collectionOptions', {
    ...options,
    validator: options.validator
      ? { $and: [options.validator, filenameIndexValidator] }
      : filenameIndexValidator,
  })
  schema.pre('save', function () {
    if (this.isNew || this.isModified('filename')) {
      const filenames = schema.path('filename').schema?.paths ?? {}
      this.set(
        filenameIndexPath,
        Object.keys(filenames)
          .map((locale) => this.get(`filename.${locale}`))
          .filter((value) => typeof value === 'string'),
      )
    }
  })
  const populated = { [filenameIndexPath]: { $type: 'string' } }
  schema.index(withPrefix ? { [filenameIndexPath]: 1, prefix: 1 } : { [filenameIndexPath]: 1 }, {
    partialFilterExpression: populated,
    unique: true,
  })
  if (withPrefix) {
    // Missing, null and empty prefixes all address the same public directory.
    schema.index(
      { [filenameIndexPath]: 1 },
      {
        partialFilterExpression: { ...populated, prefix: { $in: [null, ''] } },
        unique: true,
      },
    )
  }
}

export function getLocalizedFilenames({ filename }: { filename: unknown }): string[] {
  if (!filename || typeof filename !== 'object') {
    return []
  }
  return Object.values(filename).filter((name): name is string => typeof name === 'string')
}
