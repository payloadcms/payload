import type { FindOptions } from '../../index.js'
import type { PayloadRequest, PopulateType, SelectType } from '../../types/index.js'
import type { TypeWithVersion } from '../../versions/types.js'
import type { Collection, TypeWithID } from '../config/types.js'

import { executeAccess } from '../../auth/executeAccess.js'
import { combineQueries } from '../../database/combineQueries.js'
import { sanitizeWhereQuery } from '../../database/sanitizeWhereQuery.js'
import { APIError, Forbidden, NotFound } from '../../errors/index.js'
import { afterRead } from '../../fields/hooks/afterRead/index.js'
import { markHistoricalFileURLs } from '../../uploads/fileVersioning/markHistoricalFileURLs.js'
import {
  checkVersionFileAccess,
  getVersionFileSelect,
} from '../../uploads/fileVersioning/versionRead.js'
import { appendNonTrashedFilter } from '../../utilities/appendNonTrashedFilter.js'
import { deepCopyObject } from '../../utilities/deepCopyObject.js'
import { hasVersionsEnabled } from '../../utilities/getVersionsConfig.js'
import { httpStatus } from '../../utilities/httpStatus.js'
import { resolveSelect } from '../../utilities/resolveSelect.js'
import { sanitizeSelect } from '../../utilities/sanitizeSelect.js'
import { buildVersionCollectionFields } from '../../versions/buildCollectionFields.js'
import {
  isInheritedReadVersionsAccess,
  withInheritedReadVersionsParentID,
} from '../../versions/isInheritedReadVersionsAccess.js'
import { buildAfterOperation } from './utilities/buildAfterOperation.js'
import { buildBeforeOperation } from './utilities/buildBeforeOperation.js'
import { prefetchVersionForInheritedReadAccess } from './utilities/prefetchVersionForInheritedReadAccess.js'

export type Arguments = {
  collection: Collection
  currentDepth?: number
  depth?: number
  disableErrors?: boolean
  id: number | string
  overrideAccess?: boolean
  populate?: PopulateType
  req: PayloadRequest
  showHiddenFields?: boolean
  trash?: boolean
} & Pick<FindOptions<string, SelectType>, 'select'>

export const findVersionByIDOperation = <TData extends TypeWithID = any>(args: Arguments) =>
  readVersionByID<TData>({ args, format: 'public' })

/** Restores use stored file metadata. A public read hook may change the displayed filename. */
export async function findStoredVersionForRestore({
  id,
  collection,
  overrideAccess,
  req,
}: Pick<Arguments, 'collection' | 'id' | 'overrideAccess' | 'req'>) {
  if (overrideAccess) {
    const { docs } = await req.payload.db.findVersions({
      collection: collection.config.slug,
      limit: 1,
      locale: 'all',
      pagination: false,
      req,
      where: { id: { equals: id } },
    })
    return docs[0]
  }
  return readVersionByID({
    args: { id, collection, depth: 0, overrideAccess, req },
    format: 'stored',
  })
}

async function readVersionByID<TData extends TypeWithID>({
  args,
  format,
}: {
  args: Arguments
  format: 'public' | 'stored'
}): Promise<TypeWithVersion<TData>> {
  const {
    id,
    collection: { config: collectionConfig },
    currentDepth,
    depth,
    disableErrors,
    overrideAccess,
    populate,
    req: { fallbackLocale, locale, payload },
    req,
    select: incomingSelect,
    showHiddenFields,
    trash = false,
  } = args

  if (!id) {
    throw new APIError('Missing ID of version.', httpStatus.BAD_REQUEST)
  }

  if (!hasVersionsEnabled(collectionConfig)) {
    if (disableErrors) {
      return null!
    }

    throw new NotFound(req.t)
  }

  // /////////////////////////////////////
  // beforeOperation - Collection
  // /////////////////////////////////////

  args = await buildBeforeOperation({
    args,
    collection: collectionConfig,
    operation: 'findVersionByID',
    overrideAccess,
  })

  const where = { id: { equals: id } }
  const versionFields = buildVersionCollectionFields(payload.config, collectionConfig, true)
  const select = sanitizeSelect({
    fields: versionFields,
    select: resolveSelect({
      config: collectionConfig.select,
      operation: 'read',
      req,
      select: incomingSelect,
    }),
    versions: true,
  })
  const dbSelect =
    format === 'stored'
      ? undefined
      : getVersionFileSelect({ collection: collectionConfig, overrideAccess, select })

  const inheritsReadAccess = isInheritedReadVersionsAccess(collectionConfig.access.readVersions)
  const shouldPrefetchVersion = !overrideAccess && inheritsReadAccess
  const prefetched = shouldPrefetchVersion
    ? await prefetchVersionForInheritedReadAccess<TData>({
        id,
        collectionConfig,
        locale: locale!,
        req,
        select: dbSelect,
        trash,
      })
    : undefined

  // /////////////////////////////////////
  // Access
  // /////////////////////////////////////

  const accessResults = !overrideAccess
    ? await executeAccess(
        {
          id,
          slug: collectionConfig.slug,
          disableErrors,
          req,
        },
        inheritsReadAccess
          ? (accessArgs) =>
              collectionConfig.access.readVersions(
                withInheritedReadVersionsParentID(accessArgs, prefetched?.parentID),
              )
          : collectionConfig.access.readVersions,
      )
    : true

  // If errors are disabled, and access returns false, return null
  if (accessResults === false) {
    return null!
  }

  const hasWhereAccess = typeof accessResults === 'object'

  let fullWhere = combineQueries(where, accessResults)

  fullWhere = appendNonTrashedFilter({
    deletedAtPath: 'version.deletedAt',
    enableTrash: collectionConfig.trash,
    trash,
    where: fullWhere,
  })

  sanitizeWhereQuery({ fields: versionFields, payload, where: fullWhere })

  // /////////////////////////////////////
  // Find by ID
  // /////////////////////////////////////

  let result = prefetched?.version as TypeWithVersion<TData>

  if (!shouldPrefetchVersion || hasWhereAccess) {
    const versionsQuery = await payload.db.findVersions<TData>({
      collection: collectionConfig.slug,
      limit: 1,
      locale: locale!,
      pagination: false,
      req,
      select: dbSelect,
      where: fullWhere,
    })

    result = versionsQuery.docs[0]!
  }

  if (!result) {
    if (!disableErrors) {
      if (!hasWhereAccess) {
        throw new NotFound(req.t)
      }
      if (hasWhereAccess) {
        throw new Forbidden(req.t)
      }
    }

    return null!
  }

  if (collectionConfig.upload && !overrideAccess) {
    await checkVersionFileAccess({
      collection: args.collection,
      req,
      row: result,
      select: format === 'stored' ? undefined : select,
    })
  }
  const storedVersion = format === 'stored' ? deepCopyObject(result) : undefined

  if (!result.version) {
    // Fallback if not selected
    ;(result as any).version = {}
  }

  // /////////////////////////////////////
  // beforeRead - Collection
  // /////////////////////////////////////

  if (collectionConfig.hooks?.beforeRead?.length) {
    for (const hook of collectionConfig.hooks.beforeRead) {
      result.version =
        (await hook({
          collection: collectionConfig,
          context: req.context,
          doc: result.version,
          overrideAccess,
          query: fullWhere,
          req,
        })) || result.version
    }
  }

  // /////////////////////////////////////
  // afterRead - Fields
  // /////////////////////////////////////

  result.version = await afterRead({
    collection: collectionConfig,
    context: req.context,
    currentDepth,
    depth: depth!,
    doc: result.version,
    // @ts-expect-error - vestiges of when tsconfig was not strict. Feel free to improve
    draft: undefined,
    fallbackLocale: fallbackLocale!,
    global: null,
    locale: locale!,
    overrideAccess: overrideAccess!,
    populate,
    req,
    select: typeof select?.version === 'object' ? select.version : undefined,
    showHiddenFields: showHiddenFields!,
  })

  // /////////////////////////////////////
  // afterRead - Collection
  // /////////////////////////////////////

  if (collectionConfig.hooks?.afterRead?.length) {
    for (const hook of collectionConfig.hooks.afterRead) {
      result.version =
        (await hook({
          collection: collectionConfig,
          context: req.context,
          doc: result.version,
          overrideAccess,
          query: fullWhere,
          req,
        })) || result.version
    }
  }

  if (collectionConfig.upload) {
    result.version = markHistoricalFileURLs({
      collectionSlug: collectionConfig.slug,
      doc: result.version,
      req,
      versionID: result.id,
    })
  }

  // /////////////////////////////////////
  // afterOperation - Collection
  // /////////////////////////////////////

  result = await buildAfterOperation({
    args,
    collection: collectionConfig,
    operation: 'findVersionByID',
    overrideAccess,
    result,
  })

  // /////////////////////////////////////
  // Return results
  // /////////////////////////////////////

  return storedVersion ?? result
}
