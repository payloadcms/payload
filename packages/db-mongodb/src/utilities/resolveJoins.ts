import type { JoinQuery, PayloadRequest, SanitizedJoins, Where } from 'payload'

import {
  appendVersionToQueryKey,
  applyBranchIDProjection,
  branchDocIDField,
  buildVersionCollectionFields,
  combineQueries,
  getBranchPredicateSync,
  projectBranchVersionParent,
  resolveBranchReadState,
  resolveBranchVersionQuery,
  rewriteBranchIDs,
  rewriteBranchVersionParents,
} from 'payload'
import { fieldShouldBeLocalized } from 'payload/shared'

import type { MongooseAdapter } from '../index.js'

import { buildBranchVisibilityStages } from '../queries/buildBranchVisibility.js'
import { buildQuery } from '../queries/buildQuery.js'
import { buildSortParam } from '../queries/buildSortParam.js'
import { resolveWhereForCollection } from './resolveWhereForCollection.js'
import { transform } from './transform.js'

export type ResolveJoinsArgs = {
  /** The MongoDB adapter instance */
  adapter: MongooseAdapter
  /** Explicit branch override for related document reads */
  branch?: false | string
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
  /** Request, for resolving the active branch */
  req?: Partial<PayloadRequest>
  /** Whether to resolve versions instead of published documents */
  versions?: boolean
}

/**
 * Resolves join relationships for a collection of documents.
 * This function fetches related documents based on join configurations and
 * attaches them to the original documents with pagination support.
 */
export async function resolveJoins({
  adapter,
  branch,
  collectionSlug,
  docs,
  draftsEnabled: readDraftChildren,
  joins,
  locale,
  projection,
  req,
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
      const parentIDs = docs.map((doc) =>
        parentIsVersion
          ? projectBranchVersionParent(doc)
          : (doc[branchDocIDField] ?? doc._id ?? doc.id),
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
      // A join subquery must carry the same branch predicate as the top-level
      // read, or a branch would see main's related documents.
      const joinBranchPredicate = getBranchPredicateSync({
        branch,
        collectionSlug: joinCollectionSlug,
        req,
      })
      const joinBranchReadState = resolveBranchReadState({
        branch,
        collectionSlug: joinCollectionSlug,
        req,
      })

      if (readLatestChildVersion) {
        const branchVersionWhere = joinBranchReadState.useBranching
          ? rewriteBranchVersionParents(appendVersionToQueryKey(whereQuery as Where))
          : await resolveBranchVersionQuery({
              branch,
              collectionSlug: joinCollectionSlug,
              req,
              where: appendVersionToQueryKey(whereQuery as Where),
            })

        whereQuery = await JoinModel.buildQuery({
          branch,
          locale,
          payload: adapter.payload,
          req,
          where: combineQueries(branchVersionWhere ?? {}, {
            latest: {
              equals: true,
            },
          }),
        })
      } else {
        if (joinBranchReadState.useBranching) {
          whereQuery = rewriteBranchIDs(whereQuery as Where) ?? {}
        } else if (joinBranchPredicate) {
          whereQuery = { and: [whereQuery as Where, joinBranchPredicate] }
        }

        whereQuery = await buildQuery({
          adapter,
          branch,
          collectionSlug: joinCollectionSlug,
          fields: targetConfig.flattenedFields,
          locale,
          req,
          where: whereQuery as Where,
        })
      }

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

      const projection = buildJoinProjection(
        dbFieldName,
        readLatestChildVersion,
        sort,
        Boolean(joinBranchPredicate) || joinBranchReadState.useBranching,
      )
      const branchVisibility = joinBranchReadState.useBranching
        ? buildBranchVisibilityStages({
            adapter,
            branch: joinBranchReadState.branch,
            collectionSlug: joinCollectionSlug,
            mode: readLatestChildVersion ? 'drafts' : 'documents',
          })
        : []

      const [results, dbCount] = branchVisibility.length
        ? await Promise.all([
            JoinModel.aggregate([
              { $match: whereQuery },
              ...branchVisibility,
              {
                $sort: Object.fromEntries(
                  Object.entries(sort).map(([key, value]) => [key, value === 'asc' ? 1 : -1]),
                ),
              },
              ...(isPolymorphicJoin
                ? []
                : [{ $skip: skip }, ...(limit > 0 ? [{ $limit: limit }] : [])]),
              { $project: projection },
            ]),
            isPolymorphicJoin
              ? Promise.resolve(0)
              : JoinModel.aggregate([
                  { $match: whereQuery },
                  ...branchVisibility,
                  { $count: 'count' },
                ]).then((rows) => rows[0]?.count ?? 0),
          ])
        : await Promise.all([
            JoinModel.find(whereQuery, projection, {
              sort,
              ...(isPolymorphicJoin ? {} : { limit, skip }),
            }).lean(),
            isPolymorphicJoin ? Promise.resolve(0) : JoinModel.countDocuments(whereQuery),
          ])

      transform({
        adapter,
        data: results,
        fields: readLatestChildVersion
          ? buildVersionCollectionFields(adapter.payload.config, targetConfig, false)
          : targetConfig.fields,
        operation: 'read',
      })

      if (readLatestChildVersion) {
        for (const result of results) {
          result.id = projectBranchVersionParent(result)
        }
      } else {
        applyBranchIDProjection({
          branch,
          collectionSlug: joinCollectionSlug,
          docs: results,
          req,
        })
      }

      // Return results with collection info for grouping
      return {
        collectionSlug: joinCollectionSlug,
        count: dbCount,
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

    let countFromDatabase = 0
    for (const collectionResult of collectionResults) {
      if (!collectionResult) {
        continue
      }

      const { collectionSlug, count, dbFieldName, readLatestChildVersion, results, sort } =
        collectionResult

      countFromDatabase += count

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

          const parentKey = parentValue as string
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
      countFromDatabase,
      grouped,
      isPolymorphicJoin,
      joinQuery,
      limit,
      localizedJoinPath,
      page,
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
      countFromDatabase,
      grouped,
      isPolymorphicJoin,
      joinQuery,
      limit,
      localizedJoinPath,
      skip,
    } = joinResult

    // Attach the joined data to each parent document
    for (const doc of docs) {
      const id = (
        parentIsVersion
          ? projectBranchVersionParent(doc)
          : (doc[branchDocIDField] ?? doc._id ?? doc.id)
      ) as string
      const children = grouped[id]?.docs || []
      const totalDocs = isPolymorphicJoin ? children.length : countFromDatabase

      // Calculate the slice for pagination
      // When limit is 0, it means unlimited - return all results
      const slice = isPolymorphicJoin
        ? limit === 0
          ? children
          : children.slice(skip, skip + limit)
        : // For non-polymorphic joins, we assume that page and limit were applied at the database level
          children

      // Create the join result object with pagination metadata
      const value: Record<string, unknown> = {
        docs: slice,
        hasNextPage: limit === 0 ? false : totalDocs > skip + slice.length,
      }

      // Include total count if requested
      if (joinQuery.count) {
        value.totalDocs = totalDocs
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
  shouldProjectBranchID: boolean,
): Record<string, 1> {
  const projection: Record<string, 1> = {
    _id: 1,
    [baseFieldName]: 1,
  }

  if (readLatestChildVersion) {
    projection.parent = 1
  }

  if (shouldProjectBranchID) {
    projection[readLatestChildVersion ? '_branchParent' : '_branchDocID'] = 1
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
