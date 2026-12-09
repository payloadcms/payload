import type { PaginateOptions, Schema, SchemaOptions } from 'mongoose'
import type { Payload, SanitizedCollectionConfig } from 'payload'

import paginate from 'mongoose-paginate-v2'

import type { MongoSchemaBuildContext } from './schemaBuildContext.js'

import { getBuildQueryPlugin } from '../queries/getBuildQueryPlugin.js'
import { buildSchema } from './buildSchema.js'
import { addLocalizedFilenameIndex } from './localizedFilenameIndex.js'

export const buildCollectionSchema = ({
  collection,
  payload,
  schemaBuildContext,
  schemaOptions = {},
}: {
  collection: SanitizedCollectionConfig
  payload: Payload
  schemaBuildContext: MongoSchemaBuildContext
  schemaOptions?: SchemaOptions
}): Schema => {
  const schema = buildSchema({
    buildSchemaOptions: {
      draftsEnabled: Boolean(
        typeof collection?.versions === 'object' && collection.versions.drafts,
      ),
      indexSortableFields: payload.config.indexSortableFields,
      options: {
        minimize: false,
        timestamps: collection.timestamps !== false,
        ...schemaOptions,
      },
    },
    compoundIndexes: collection.sanitizedIndexes,
    configFields: collection.fields,
    flattenedFields: collection.flattenedFields,
    payload,
    schemaBuildContext,
    schemaPath: `collection:${collection.slug}`,
  })

  if (
    collection.upload.localized &&
    payload.config.localization &&
    !collection.upload.filenameCompoundIndex
  ) {
    // Removing a locale's file writes null. Only a populated filename needs to be unique.
    for (const locale of payload.config.localization.localeCodes) {
      const path = `filename.${locale}`
      const filename = schema.path(path)
      if (filename?.options.unique) {
        filename.index({ partialFilterExpression: { [path]: { $type: 'string' } }, unique: true })
      }
    }
  }

  if (Array.isArray(collection.upload.filenameCompoundIndex)) {
    const fields = collection.upload.filenameCompoundIndex
    const locales =
      collection.upload.localized &&
      payload.config.localization &&
      collection.flattenedFields.some((field) => field.localized && fields.includes(field.name))
        ? payload.config.localization.localeCodes
        : [undefined]
    for (const locale of locales) {
      const indexDefinition = Object.fromEntries(
        fields.map((name) => {
          const localized =
            locale &&
            collection.flattenedFields.some((field) => field.name === name && field.localized)
          return [localized ? `${name}.${locale}` : name, 1 as const]
        }),
      )
      schema.index(indexDefinition, {
        ...(locale && { partialFilterExpression: { [`filename.${locale}`]: { $type: 'string' } } }),
        unique: true,
      })
    }
  }

  addLocalizedFilenameIndex({ collection, schema })

  schema
    .plugin<any, PaginateOptions>(paginate, { useEstimatedCount: true })
    .plugin(getBuildQueryPlugin({ collectionSlug: collection.slug }))

  return schema
}
