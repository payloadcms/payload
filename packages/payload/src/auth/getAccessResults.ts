import type { AllOperations, PayloadRequest } from '../types/index.js'
import type { Permissions, SanitizedPermissions } from './types.js'

import { hasPendingBranchMerge, resolveBranch } from '../branching/resolveBranch.js'
import { MAIN_BRANCH } from '../branching/types.js'
import { getEntityPermissions } from '../utilities/getEntityPermissions/getEntityPermissions.js'
import { sanitizePermissions } from '../utilities/sanitizePermissions.js'

type GetAccessResultsArgs = {
  req: PayloadRequest
}
export async function getAccessResults({
  req,
}: GetAccessResultsArgs): Promise<SanitizedPermissions> {
  const results = {
    collections: {},
    globals: {},
  } as Permissions
  const { payload, user } = req

  const isLoggedIn = !!user
  const userCollectionConfig =
    user && user.collection ? payload?.collections?.[user.collection]?.config : null

  if (userCollectionConfig && payload.config.admin.user === user?.collection) {
    results.canAccessAdmin = userCollectionConfig.access.admin
      ? await userCollectionConfig.access.admin({ slug: userCollectionConfig.slug, req })
      : isLoggedIn
  } else {
    results.canAccessAdmin = false
  }
  const blockReferencesPermissions = {}
  // Share the lookup across this permission calculation only. The caller may reuse req
  // after queueing or canceling a merge.
  const branch = resolveBranch({ req })
  const isBranchScheduled = branch !== MAIN_BRANCH && (await hasPendingBranchMerge({ branch, req }))

  await Promise.all(
    payload.config.collections.map(async (collection) => {
      const collectionOperations: AllOperations[] = [
        'create',
        'read',
        'update',
        'delete',
        'validate',
      ]

      if (
        collection.auth &&
        typeof collection.auth.maxLoginAttempts !== 'undefined' &&
        collection.auth.maxLoginAttempts !== 0
      ) {
        collectionOperations.push('unlock')
      }

      if (collection.versions) {
        collectionOperations.push('readVersions')
      }

      const collectionPermissions = await getEntityPermissions({
        blockReferencesPermissions,
        entity: collection,
        entityType: 'collection',
        fetchData: false,
        isBranchScheduled,
        operations: collectionOperations,
        req,
      })
      results.collections![collection.slug] = collectionPermissions
    }),
  )

  await Promise.all(
    payload.config.globals.map(async (global) => {
      const globalOperations: AllOperations[] = ['read', 'update', 'validate']

      if (global.versions) {
        globalOperations.push('readVersions')
      }

      const globalPermissions = await getEntityPermissions({
        blockReferencesPermissions,
        entity: global,
        entityType: 'global',
        fetchData: false,
        isBranchScheduled,
        operations: globalOperations,
        req,
      })
      results.globals![global.slug] = globalPermissions
    }),
  )

  return sanitizePermissions(results)
}
