import type { PaginateOptions } from 'mongoose'
import type { Init } from 'payload'

import mongoose from 'mongoose'
import paginate from 'mongoose-paginate-v2'
import {
  buildVersionCollectionFields,
  buildVersionCompoundIndexes,
  buildVersionGlobalFields,
} from 'payload'

import type { MongooseAdapter } from './index.js'
import type { MongoSchemaBuildContext } from './models/schemaBuildContext.js'
import type { CollectionModel, GlobalModel } from './types.js'

import { buildCollectionSchema } from './models/buildCollectionSchema.js'
import { buildGlobalModel } from './models/buildGlobalModel.js'
import { buildSchema } from './models/buildSchema.js'
import { createMongoSchemaBuildContext } from './models/schemaBuildContext.js'
import { getBuildQueryPlugin } from './queries/getBuildQueryPlugin.js'
import { getDBName } from './utilities/getDBName.js'
import { invalidateActiveTransactions } from './utilities/getSession.js'

export const init: Init = async function init(this: MongooseAdapter) {
  // Always create a scoped, **unopened** connection object
  // (no URI here; models compile per-connection and do not require an open socket)
  this.connection ??= mongoose.createConnection()

  let schemaBuildContext: MongoSchemaBuildContext | undefined

  try {
    if (this.afterCreateConnection) {
      // The callback can write through the retained connection before it fails.
      if (this.payload._reload) {
        this.payload._reload.retry = false
      }
      await this.afterCreateConnection(this)
    }

    const collections: MongooseAdapter['collections'] = {}
    const versions: MongooseAdapter['versions'] = {}
    schemaBuildContext = createMongoSchemaBuildContext({ connection: this.connection })

    for (const collection of this.payload.config.collections) {
      const schemaOptions = this.collectionsSchemaOptions?.[collection.slug]

      const schema = buildCollectionSchema({
        collection,
        payload: this.payload,
        schemaBuildContext,
        schemaOptions,
      })
      if (collection.versions) {
        const versionModelName = getDBName({ config: collection, versions: true })

        const versionCollectionFields = buildVersionCollectionFields(
          this.payload.config,
          collection,
        )

        const versionSchema = buildSchema({
          buildSchemaOptions: {
            disableUnique: true,
            draftsEnabled: true,
            indexSortableFields: this.payload.config.indexSortableFields,
            options: {
              minimize: false,
              timestamps: false,
              ...schemaOptions,
            },
          },
          compoundIndexes: buildVersionCompoundIndexes({ indexes: collection.sanitizedIndexes }),
          configFields: versionCollectionFields,
          isVersion: true,
          payload: this.payload,
          schemaBuildContext,
          schemaPath: `collection:${collection.slug}`,
        })

        versionSchema.plugin<any, PaginateOptions>(paginate, { useEstimatedCount: true }).plugin(
          getBuildQueryPlugin({
            collectionSlug: collection.slug,
            versionsFields: buildVersionCollectionFields(this.payload.config, collection, true),
          }),
        )

        const versionCollectionName =
          this.autoPluralization === true && !collection.dbName ? undefined : versionModelName

        versions[collection.slug] = this.connection.model<Record<string, unknown>, CollectionModel>(
          versionModelName,
          versionSchema,
          versionCollectionName,
        )
      }

      const modelName = getDBName({ config: collection })
      const collectionName =
        this.autoPluralization === true && !collection.dbName ? undefined : modelName

      collections[collection.slug] = this.connection.model<
        Record<string, unknown>,
        CollectionModel
      >(modelName, schema, collectionName)
    }

    const globals = buildGlobalModel({ adapter: this, schemaBuildContext }) as GlobalModel

    for (const global of this.payload.config.globals) {
      if (global.versions) {
        const versionModelName = getDBName({ config: global, versions: true })

        const versionGlobalFields = buildVersionGlobalFields(this.payload.config, global)

        const versionSchema = buildSchema({
          buildSchemaOptions: {
            disableUnique: true,
            draftsEnabled: true,
            indexSortableFields: this.payload.config.indexSortableFields,
            options: {
              minimize: false,
              timestamps: false,
            },
          },
          configFields: versionGlobalFields,
          isVersion: true,
          payload: this.payload,
          schemaBuildContext,
          schemaPath: `global:${global.slug}`,
        })

        versionSchema.plugin<any, PaginateOptions>(paginate, { useEstimatedCount: true }).plugin(
          getBuildQueryPlugin({
            versionsFields: buildVersionGlobalFields(this.payload.config, global, true),
          }),
        )

        versions[global.slug] = this.connection.model<Record<string, unknown>, CollectionModel>(
          versionModelName,
          versionSchema,
          versionModelName,
        )
      }
    }

    // Publish the complete model set together, including removals and version history.
    if (
      bindingsChanged({ next: collections, previous: this.collections }) ||
      bindingsChanged({ next: versions, previous: this.versions })
    ) {
      invalidateActiveTransactions(this)
    }

    this.collections = collections
    this.globals = globals
    this.versions = versions
  } catch (error) {
    // A later reload may restore the old bindings before a pending transaction resumes.
    invalidateActiveTransactions(this)
    throw error
  } finally {
    schemaBuildContext?.clear()
  }
}

const bindingsChanged = ({
  next,
  previous,
}: {
  next: Record<string, CollectionModel>
  previous: Record<string, CollectionModel>
}) =>
  Object.entries(previous).some(
    ([slug, model]) =>
      !Object.hasOwn(next, slug) || model.collection.name !== next[slug]!.collection.name,
  )
