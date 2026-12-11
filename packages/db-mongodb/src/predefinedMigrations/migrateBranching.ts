import type { ClientSession, mongo, Schema } from 'mongoose'
import type { Payload } from 'payload'

import { branchField, MAIN_BRANCH } from 'payload'

import type { MongooseAdapter } from '../index.js'
import type { CollectionModel, GlobalModel } from '../types.js'

import { getBranchingIndexReplacements, getIndexName } from './getBranchingIndexReplacements.js'

type BranchingMigrationArgs = {
  payload: Payload
  session?: ClientSession
}

type BranchingModel = CollectionModel | GlobalModel

const legacyMainFilter = {
  $or: [{ [branchField]: { $exists: false } }, { [branchField]: null }],
}

/**
 * Backfills branch identity before replacing legacy indexes with the current schema indexes.
 *
 * Run this generated migration after enabling branching. Backfill errors stop the migration
 * before any indexes are removed, so uniqueness conflicts remain visible and recoverable.
 * Build the branch-scoped constraints before dropping their unscoped predecessors.
 * Only recognized unscoped counterparts of configured branch-scoped unique indexes are dropped;
 * unrelated indexes and indexes with custom options are preserved.
 */
export const migrateBranching = async ({
  payload,
  session,
}: BranchingMigrationArgs): Promise<void> => {
  const branching = payload.config.branching

  if (!branching?.enabled) {
    payload.logger.info({ msg: 'Branching is not enabled, skipping branching migration' })
    return
  }

  const adapter = payload.db as MongooseAdapter
  const models = new Set<BranchingModel>()
  const updateOptions = session ? { session } : {}

  payload.logger.info({ msg: 'Starting branching data and index migration' })

  for (const collectionSlug of branching.branchableCollections) {
    const collectionModel = adapter.collections[collectionSlug]
    const versionModel = adapter.versions[collectionSlug]

    if (!collectionModel) {
      throw new Error(`Could not find MongoDB model for branchable collection "${collectionSlug}".`)
    }

    await collectionModel.collection.updateMany(
      legacyMainFilter,
      { $set: { [branchField]: MAIN_BRANCH } },
      updateOptions,
    )
    models.add(collectionModel)

    if (versionModel) {
      await versionModel.collection.updateMany(
        legacyMainFilter,
        { $set: { [branchField]: MAIN_BRANCH } },
        updateOptions,
      )
      models.add(versionModel)
    }
  }

  if (branching.branchableGlobals.size) {
    await adapter.globals.collection.updateMany(
      {
        ...legacyMainFilter,
        globalType: { $in: Array.from(branching.branchableGlobals) },
      },
      { $set: { [branchField]: MAIN_BRANCH } },
      updateOptions,
    )
    models.add(adapter.globals)

    for (const globalSlug of branching.branchableGlobals) {
      const versionModel = adapter.versions[globalSlug]

      if (versionModel) {
        await versionModel.collection.updateMany(
          legacyMainFilter,
          { $set: { [branchField]: MAIN_BRANCH } },
          updateOptions,
        )
        models.add(versionModel)
      }
    }
  }

  const replacements = new Map<BranchingModel, Set<string>>()
  for (const collectionSlug of branching.branchableCollections) {
    const model = adapter.collections[collectionSlug]!
    replacements.set(
      model,
      await getBranchingIndexReplacements({
        collection: payload.collections[collectionSlug]!.config,
        model,
        payload,
      }),
    )
  }

  // A lookup may reuse the name of the old unique index (e.g. filename_1).
  // Build everything else across all models before removing any constraint.
  const deferred = new Set<BranchingModel>()
  for (const model of models) {
    const oldNames = replacements.get(model)
    const indexes = model.schema.indexes()
    const ready = indexes.filter(
      ([fields, options]) => options.unique || !oldNames?.has(getIndexName({ fields, options })),
    )
    if (ready.length === indexes.length) {
      await model.createIndexes()
    } else {
      // Mongoose uses toCreate in syncIndexes to build a subset with the model's index options.
      const options: { toCreate: ReturnType<Schema['indexes']> } & mongo.CreateIndexesOptions = {
        toCreate: ready,
      }
      await model.createIndexes(options)
      deferred.add(model)
    }
  }

  for (const [model, indexNames] of replacements) {
    for (const indexName of indexNames) {
      payload.logger.info({
        msg: `Replacing legacy branching index "${indexName}" on "${model.collection.name}"`,
      })
      await model.collection.dropIndex(indexName)
    }
  }

  for (const model of deferred) {
    await model.createIndexes()
  }

  payload.logger.info({ msg: 'Branching data and index migration completed successfully' })
}
