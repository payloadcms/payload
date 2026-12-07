import type { PaginateOptions, Schema, SchemaOptions } from 'mongoose'
import type { Payload, SanitizedCollectionConfig } from 'payload'

import paginate from 'mongoose-paginate-v2'

import type { MongoSchemaBuildContext } from './schemaBuildContext.js'

import { getBuildQueryPlugin } from '../queries/getBuildQueryPlugin.js'
import { buildSchema } from './buildSchema.js'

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

  schema
    .plugin<any, PaginateOptions>(paginate, { useEstimatedCount: true })
    .plugin(getBuildQueryPlugin({ collectionSlug: collection.slug }))

  return schema
}
