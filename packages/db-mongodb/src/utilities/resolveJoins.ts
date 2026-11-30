import type { JoinQuery, SanitizedJoins, Where } from 'payload'

import { appendVersionToQueryKey, buildVersionCollectionFields, combineQueries } from 'payload'
import { fieldShouldBeLocalized } from 'payload/shared'

import type { MongooseAdapter } from '../index.js'

import { buildQuery } from '../queries/buildQuery.js'
import { buildSortParam } from '../queries/buildSortParam.js'
import { resolveWhereForCollection } from './resolveWhereForCollection.js'
import { transform } from './transform.js'

export type ResolveJoinsArgs = {
  /** The MongoDB adapter instance */
  adapter: MongooseAdapter
  /** The slug of the collection being queried */
  collectionSlug: string
  /** Array of documents to resolve joins for */
  docs: Record<string, unknown>[]
  draftsEnabled?: boolean
  /** Join query specifications (which joins to resolve and how) */
  joins?: JoinQuery
  /** Optional locale for localized queries */
  locale?: string
  /** Optional projection for the join query */
  projection?: Record<string, true>
  /** Whether to resolve versions instead of published documents */
  versions?: boolean
}

type ResolvedJoin = {
  docs: unknown[]
  hasNextPage: boolean
  totalDocs?: number
}

/**
 * Resolves join relationships for a collection of documents.
 * This function fetches related documents based on join configurations and
 * attaches them to the original documents with pagination support.
 */
export async function resolveJoins({
  adapter,
  collectionSlug,
  docs,
  draftsEnabled: readDraftChildren,
  joins,
  locale,
  projection,
  versions: parentIsVersion = false,
}: ResolveJoinsArgs): Promise<void> {
  // Early return if no joins are specified or no documents to process
  if (!joins || docs.length === 0) {
    return
  }

  // Get the collection configuration from the adapter
  const collectionConfig = adapter.payload.collections[collectionSlug]?.config
  if (!collectionConfig) {
    return
  }

  // Build a map of join paths to their configurations for quick lookup
  // This flattens the nested join structure into a single map keyed by join path
  const joinMap: Record<string, { targetCollection: string } & SanitizedJoin> = {}

  // Add regular joins
  for (const [target, joinList] of Object.entries(collectionConfig.joins)) {
    for (const join of joinList) {
      joinMap[join.joinPath] = { ...join, targetCollection: target }
    }
  }

  // Add polymorphic joins
  for (const join of collectionConfig.polymorphicJoins || []) {
    // For polymorphic joins, we use the collections array as the target
    joinMap[join.joinPath] = { ...join, targetCollection: join.field.collection as string }
  }

  // Process each requested join concurrently
  const joinPromises = Object.entries(joins).map(async ([joinPath, joinQuery]) => {
    if (!joinQuery) {
      return null
    }

    // If a projection is provided, and the join path is not in the projection, skip it
    if (projection && !projection[joinPath]) {
      return null
    }

    // Get the join definition from our map
    const joinDef = joinMap[joinPath]
    if (!joinDef) {
      return null
    }

    // Normalize collections to always be an array for unified processing
    const allCollections = Array.isArray(joinDef.field.collection)
      ? joinDef.field.collection
      : [joinDef.field.collection]

    // Use the provided locale or fall back to the default locale for localized fields
    const localizationConfig = adapter.payload.config.localization
    const effectiveLocale =
      locale ||
      (typeof localizationConfig === 'object' &&
        localizationConfig &&
        localizationConfig.defaultLocale)

    // Check if this is a polymorphic collection join (where field.collection is an array)
    const isPolymorphicJoin = Array.isArray(joinDef.field.collection)

    // Apply pagination settings
    const limit = joinQuery.limit ?? joinDef.field.defaultLimit ?? 10
    const page = joinQuery.page ?? 1
    const skip = (page - 1) * limit

    const regularResultsByParent = new Map<string, ResolvedJoin>()

    // Process collections concurrently
    const collectionPromises = allCollections.map(async (joinCollectionSlug) => {
      const targetConfig = adapter.payload.collections[joinCollectionSlug]?.config
      if (!targetConfig) {
        return null
      }

      const readLatestChildVersion =
        (readDraftChildren || parentIsVersion) && Boolean(targetConfig.versions?.drafts)
      let JoinModel
      if (readLatestChildVersion) {
        JoinModel = adapter.versions[targetConfig.slug]
      } else {
        JoinModel = adapter.collections[targetConfig.slug]
      }

      if (!JoinModel) {
        return null
      }

      // Extract all parent document IDs to use in the join query
      const parentIDs = docs.map((d) =>
        parentIsVersion ? (d.parent ?? d._id ?? d.id) : (d._id ?? d.id),
      )

      let whereQuery: Record<string, unknown> = joinQuery.where || {}

      if (isPolymorphicJoin) {
        const condition = resolveWhereForCollection({
          collectionSlug: joinCollectionSlug,
          flattenedFields: targetConfig.flattenedFields,
          usesObjectIDs: !adapter.payload.collections[joinCollectionSlug]?.customIDType,
          where: joinQuery.where || {},
        })

        // Skip targets whose collection-specific condition cannot be satisfied.
        if (condition.matches === 'no-documents') {
          return null
        }

        // Only unresolved document conditions need to reach the database.
        if (condition.matches === 'documents-matching-where') {
          whereQuery = condition.where
        } else {
          whereQuery = {}
        }
      }

      whereQuery = readLatestChildVersion
        ? await JoinModel.buildQuery({
            locale,
            payload: adapter.payload,
            where: combineQueries(appendVersionToQueryKey(whereQuery as Where), {
              latest: {
                equals: true,
              },
            }),
          })
        : await buildQuery({
            adapter,
            collectionSlug: joinCollectionSlug,
            fields: targetConfig.flattenedFields,
            locale,
            where: whereQuery as Where,
          })

      // Handle localized paths and version prefixes
      let dbFieldName = joinDef.field.on

      if (effectiveLocale && typeof localizationConfig === 'object' && localizationConfig) {
        const pathSegments = joinDef.field.on.split('.')
        const transformedSegments: string[] = []
        const fields = targetConfig.flattenedFields

        for (let i = 0; i < pathSegments.length; i++) {
          const segment = pathSegments[i]!
          transformedSegments.push(segment)

          // Check if this segment corresponds to a localized field
          const fieldAtSegment = fields.find((f) => f.name === segment)
          if (fieldAtSegment && fieldAtSegment.localized) {
            transformedSegments.push(effectiveLocale)
          }
        }

        dbFieldName = transformedSegments.join('.')
      }

      // Add version prefix for draft queries
      if (readLatestChildVersion) {
        dbFieldName = `version.${dbFieldName}`
      }

      // Check if the target field is a polymorphic relationship
      const isPolymorphic = joinDef.targetField
        ? Array.isArray(joinDef.targetField.relationTo)
        : false

      const parentRestriction = isPolymorphic
        ? {
            [`${dbFieldName}.relationTo`]: collectionSlug,
            [`${dbFieldName}.value`]: { $in: parentIDs },
          }
        : { [dbFieldName]: { $in: parentIDs } }

      if (Object.keys(parentRestriction).some((path) => Object.hasOwn(whereQuery, path))) {
        whereQuery = { $and: [whereQuery, parentRestriction] }
      } else {
        whereQuery = { ...whereQuery, ...parentRestriction }
      }

      // buildSortParam appends a fallback, so preserve caller and configured sort arrays.
      let requestedSort = joinQuery.sort || joinDef.field.defaultSort || targetConfig.defaultSort

      if (Array.isArray(requestedSort)) {
        requestedSort = [...requestedSort]
      }

      // Resolve document fields and fallback sorting before translating to the version schema.
      const documentSort = buildSortParam({
        adapter,
        config: adapter.payload.config,
        fields: targetConfig.flattenedFields,
        locale,
        sort: requestedSort,
        timestamps: true,
      })

      let sort = documentSort

      if (readLatestChildVersion) {
        sort = {}

        for (const [path, direction] of Object.entries(documentSort)) {
          if (path === '_id') {
            sort.parent = direction
            continue
          }

          sort[`version.${path}`] = direction
        }
      }

      const projection = buildJoinProjection(dbFieldName, readLatestChildVersion, sort)

      let resultFields = targetConfig.fields

      if (readLatestChildVersion) {
        resultFields = buildVersionCollectionFields(adapter.payload.config, targetConfig, false)
      }

      if (!isPolymorphicJoin) {
        const parentQueryBatchSize = 4

        for (let offset = 0; offset < parentIDs.length; offset += parentQueryBatchSize) {
          const batch = parentIDs.slice(offset, offset + parentQueryBatchSize)

          await Promise.all(
            batch.map(async (parentID) => {
              let membership: Record<string, unknown> = { [dbFieldName]: parentID }

              if (isPolymorphic) {
                membership = {
                  [`${dbFieldName}.relationTo`]: collectionSlug,
                  [`${dbFieldName}.value`]: parentID,
                }
              }

              const parentWhere = { $and: [whereQuery, membership] }
              const query = JoinModel.find(parentWhere, projection, { skip, sort })

              if (limit > 0) {
                query.limit(limit + 1)
              }

              let countPromise: Promise<number | undefined> = Promise.resolve(undefined)

              if (joinQuery.count) {
                countPromise = JoinModel.countDocuments(parentWhere).exec()
              }

              const [results, totalDocs] = await Promise.all([query.lean(), countPromise])
              const value: ResolvedJoin = {
                docs: [],
                hasNextPage: limit > 0 && results.length > limit,
              }
              let pageResults = results

              if (limit > 0) {
                pageResults = results.slice(0, limit)
              }

              transform({
                adapter,
                data: pageResults,
                fields: resultFields,
                operation: 'read',
              })

              value.docs = pageResults.map((result) => {
                if (readLatestChildVersion) {
                  return result.parent
                }
                return result.id
              })

              if (joinQuery.count) {
                value.totalDocs = totalDocs
              }

              regularResultsByParent.set(String(parentID), value)
            }),
          )
        }

        return null
      }

      const results = await JoinModel.find(whereQuery, projection, { sort }).lean()

      transform({
        adapter,
        data: results,
        fields: resultFields,
        operation: 'read',
      })

      // Return results with collection info for grouping
      return {
        collectionSlug: joinCollectionSlug,
        dbFieldName,
        readLatestChildVersion,
        results,
        sort: Object.fromEntries(
          Object.entries(documentSort).map(([path, direction]) => {
            if (path === '_id') {
              return ['id', direction]
            }

            return [path, direction]
          }),
        ),
      }
    })

    const collectionResults = await Promise.all(collectionPromises)

    // Group the results by parent ID
    const grouped: Record<
      string,
      {
        docs: Record<string, unknown>[]
        sort: Record<string, string>
      }
    > = {}

    for (const collectionResult of collectionResults) {
      if (!collectionResult) {
        continue
      }

      const { collectionSlug, dbFieldName, readLatestChildVersion, results, sort } =
        collectionResult

      for (const result of results) {
        let document: Record<string, unknown> = result

        if (readLatestChildVersion) {
          result.id = result.parent
          document = result.version as Record<string, unknown>
        }

        const parentValues = getByPathWithArrays(result, dbFieldName) as (
          | { relationTo: string; value: number | string }
          | number
          | string
        )[]

        if (parentValues.length === 0) {
          continue
        }

        // A child can point at the same parent from several array rows or blocks
        const addedParentKeys = new Set<string>()

        for (let parentValue of parentValues) {
          if (!parentValue) {
            continue
          }

          if (typeof parentValue === 'object') {
            parentValue = parentValue.value
          }

          const joinData = {
            relationTo: collectionSlug,
            value: result.id,
          }

          const parentKey = String(parentValue)
          if (addedParentKeys.has(parentKey)) {
            continue
          }
          addedParentKeys.add(parentKey)

          if (!grouped[parentKey]) {
            grouped[parentKey] = {
              docs: [],
              sort,
            }
          }

          // Always store the ObjectID reference in polymorphic format
          grouped[parentKey].docs.push({
            ...document,
            id: result.id,
            __joinData: joinData,
          })
        }
      }
    }

    for (const results of Object.values(grouped)) {
      // Keep MongoDB's order for regular joins; only combined polymorphic results need sorting.
      if (isPolymorphicJoin) {
        results.docs.sort((a, b) => {
          for (const [fieldName, sortOrder] of Object.entries(results.sort)) {
            const sort = sortOrder === 'asc' ? 1 : -1
            const aValue = getJoinSortValue({ ascending: sort === 1, doc: a, path: fieldName })
            const bValue = getJoinSortValue({ ascending: sort === 1, doc: b, path: fieldName })
            if (aValue === undefined || bValue === undefined) {
              continue
            }
            if (aValue < bValue) {
              return -1 * sort
            }
            if (aValue > bValue) {
              return 1 * sort
            }
          }
          return 0
        })
      }
      results.docs = results.docs.map(
        (doc) => (isPolymorphicJoin ? doc.__joinData : doc.id) as Record<string, unknown>,
      )
    }

    // Determine if the join field should be localized
    const localeSuffix =
      fieldShouldBeLocalized({
        field: joinDef.field,
        parentIsLocalized: joinDef.parentIsLocalized,
      }) &&
      adapter.payload.config.localization &&
      effectiveLocale
        ? `.${effectiveLocale}`
        : ''

    // Adjust the join path with locale suffix if needed
    const localizedJoinPath = `${joinPath}${localeSuffix}`

    return {
      grouped,
      isPolymorphicJoin,
      joinQuery,
      limit,
      localizedJoinPath,
      regularResultsByParent,
      skip,
    }
  })

  // Wait for all join operations to complete
  const joinResults = await Promise.all(joinPromises)

  // Process the results and attach them to documents
  for (const joinResult of joinResults) {
    if (!joinResult) {
      continue
    }

    const {
      grouped,
      isPolymorphicJoin,
      joinQuery,
      limit,
      localizedJoinPath,
      regularResultsByParent,
      skip,
    } = joinResult

    // Attach the joined data to each parent document
    for (const doc of docs) {
      const id = (
        parentIsVersion ? (doc.parent ?? doc._id ?? doc.id) : (doc._id ?? doc.id)
      ) as string
      let value = regularResultsByParent.get(String(id))

      if (isPolymorphicJoin) {
        const children = grouped[String(id)]?.docs || []
        let slice = children

        if (limit !== 0) {
          slice = children.slice(skip, skip + limit)
        }

        value = {
          docs: slice,
          hasNextPage: limit !== 0 && children.length > skip + slice.length,
        }

        if (joinQuery.count) {
          value.totalDocs = children.length
        }
      }

      if (!value) {
        value = { docs: [], hasNextPage: false }

        if (joinQuery.count) {
          value.totalDocs = 0
        }
      }

      // Navigate to the correct nested location in the document and set the join data
      // This handles nested join paths like "user.posts" by creating intermediate objects
      const segments = localizedJoinPath.split('.')
      let ref: Record<string, unknown>
      if (parentIsVersion) {
        if (!doc.version) {
          doc.version = {}
        }
        ref = doc.version as Record<string, unknown>
      } else {
        ref = doc
      }

      for (let i = 0; i < segments.length - 1; i++) {
        const seg = segments[i]!
        if (!ref[seg]) {
          ref[seg] = {}
        }
        ref = ref[seg] as Record<string, unknown>
      }
      // Set the final join data at the target path
      ref[segments[segments.length - 1]!] = value
    }
  }
}

type SanitizedJoin = SanitizedJoins[string][number]

/**
 * Builds projection for join queries
 */
function buildJoinProjection(
  baseFieldName: string,
  readLatestChildVersion: boolean,
  sort: Record<string, string>,
): Record<string, 1> {
  const projection: Record<string, 1> = {
    _id: 1,
    [baseFieldName]: 1,
  }

  if (readLatestChildVersion) {
    projection.parent = 1
  }

  for (const fieldName of Object.keys(sort)) {
    projection[fieldName] = 1
  }

  return projection
}

/** MongoDB sorts arrays by their minimum ascending or maximum descending value. */
function getJoinSortValue({
  ascending,
  doc,
  path,
}: {
  ascending: boolean
  doc: unknown
  path: string
}): Date | number | string | undefined {
  const values = getByPathWithArrays(doc, path) as (Date | number | string)[]
  let sortValue = values[0]

  for (const value of values) {
    if (sortValue === undefined) {
      sortValue = value
      continue
    }

    if ((ascending && value < sortValue) || (!ascending && value > sortValue)) {
      sortValue = value
    }
  }

  return sortValue
}

/**
 * Enhanced utility function to safely traverse nested object properties using dot notation
 * Handles arrays by searching through array elements for matching values
 * @param doc - The document to traverse
 * @param path - Dot-separated path (e.g., "array.category")
 * @returns Array of values found at the specified path (for arrays) or single value
 */
function getByPathWithArrays(doc: unknown, path: string): unknown[] {
  const segments = path.split('.')
  let current = doc

  for (let i = 0; i < segments.length; i++) {
    const segment = segments[i]!

    if (current === undefined || current === null) {
      return []
    }

    // Get the value at the current segment
    const value = (current as Record<string, unknown>)[segment]

    if (value === undefined || value === null) {
      return []
    }

    // If this is the last segment, return the value(s)
    if (i === segments.length - 1) {
      return Array.isArray(value) ? value : [value]
    }

    // If the value is an array and we have more segments to traverse
    if (Array.isArray(value)) {
      const remainingPath = segments.slice(i + 1).join('.')
      const results: unknown[] = []

      // Search through each array element
      for (const item of value) {
        if (item && typeof item === 'object') {
          const subResults = getByPathWithArrays(item, remainingPath)
          results.push(...subResults)
        }
      }

      return results
    }

    // Continue traversing
    current = value
  }

  return []
}
