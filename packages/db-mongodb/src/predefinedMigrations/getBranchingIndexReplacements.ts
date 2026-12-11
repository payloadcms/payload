import type { IndexDefinition, IndexOptions } from 'mongoose'
import type { Payload, SanitizedCollectionConfig } from 'payload'

import { isDeepStrictEqual } from 'node:util'
import { branchDocIDField, branchField } from 'payload'

import type { CollectionModel } from '../types.js'

import { buildSchema } from '../models/buildSchema.js'

export const getIndexName = ({
  fields,
  options,
}: {
  fields: IndexDefinition
  options: IndexOptions
}): string => options.name ?? Object.entries(fields).flat().join('_')

const legacyIndexProperties = new Set([
  'background',
  'key',
  'name',
  'ns',
  'partialFilterExpression',
  'sparse',
  'unique',
  'v',
])

export const getBranchingIndexReplacements = async ({
  collection,
  model,
  payload,
}: {
  collection: SanitizedCollectionConfig
  model: CollectionModel
  payload: Payload
}): Promise<Set<string>> => {
  // Let the schema builder reproduce pre-branch locale expansion, filters and explicit names.
  const compoundIndexes = collection.sanitizedIndexes
    .filter(
      ({ fields, unique }) =>
        unique &&
        fields.some(({ path }) => path === branchField) &&
        !fields.some(({ path }) => path === branchDocIDField),
    )
    .map((index) => ({
      ...index,
      fields: index.fields.filter(({ path }) => path !== branchField),
    }))
  const legacy = buildSchema({
    buildSchemaOptions: {},
    compoundIndexes,
    configFields: [],
    payload,
  }).indexes()

  // Optional/localized unique fields used sparse indexes before their conversion to a
  // single-field requireExists filter. Drafts also made required unique fields sparse.
  const draftsEnabled = typeof collection.versions === 'object' && collection.versions.drafts
  for (const [fields, options] of [...legacy]) {
    const paths = Object.keys(fields)
    if (paths.length !== 1) {
      continue
    }
    const fieldFilter = { [paths[0]!]: { $exists: true } }
    if (
      isDeepStrictEqual(options.partialFilterExpression, fieldFilter) ||
      (draftsEnabled && !options.partialFilterExpression)
    ) {
      legacy.push([fields, { sparse: true, unique: true }])
    }
  }

  // Upload filename indexes are added outside the compound index schema builder.
  const filenameIndex = collection.upload.filenameCompoundIndex
  if (Array.isArray(filenameIndex) && filenameIndex.includes(branchField)) {
    const fields = Object.fromEntries(
      filenameIndex.filter((path) => path !== branchField).map((path) => [path, 1] as const),
    )
    legacy.push([fields, { unique: true }])
    if (Object.keys(fields).length === 1 && 'filename' in fields) {
      legacy.push([fields, { sparse: true, unique: true }])
    }
  }

  const replacements = new Set<string>()
  if (!legacy.length) {
    return replacements
  }

  const indexes = await model.collection.indexes().catch((error: unknown) => {
    // With automatic collection creation disabled, a new collection has no catalog yet.
    if (error instanceof Error && 'code' in error && error.code === 26) {
      return []
    }
    throw error
  })
  for (const index of indexes) {
    if (!index.name || index.name === '_id_' || !index.unique) {
      continue
    }
    const candidates = legacy.filter(([fields]) =>
      isDeepStrictEqual(Object.entries(fields), Object.entries(index.key)),
    )
    if (!candidates.length) {
      continue
    }
    if (
      !model.schema.options.collation &&
      Object.keys(index).every((option) => legacyIndexProperties.has(option)) &&
      candidates.some(
        ([fields, options]) =>
          getIndexName({ fields, options }) === index.name &&
          Boolean(options.sparse) === Boolean(index.sparse) &&
          isDeepStrictEqual(options.partialFilterExpression, index.partialFilterExpression),
      )
    ) {
      replacements.add(index.name)
    } else {
      payload.logger.warn({
        msg: `Preserving index "${index.name}" on "${model.collection.name}": its name or options differ from the generated index. Review this constraint before using branches.`,
      })
    }
  }

  return replacements
}
