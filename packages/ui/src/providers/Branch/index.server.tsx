import type { PayloadRequest, ViewTypes } from 'payload'

import { resolveBranch } from 'payload'
import { branchesCollectionSlug, MAIN_BRANCH } from 'payload/shared'
import React from 'react'

import type { BranchContext, BranchOption } from './index.js'

// eslint-disable-next-line payload/no-imports-from-exports-dir -- Server component must reference exports dir for proper client boundary
import { BranchProvider } from '../../exports/client/index.js'

/**
 * Loads the branches the user can read and the request's URL branch, then
 * hands both to the client provider.
 *
 * Renders nothing of its own when branching is disabled, so a config without
 * `branching` pays for none of this.
 */
export const RenderBranchProvider = async ({
  children,
  collectionSlug,
  globalSlug,
  req,
  viewType,
}: {
  children: React.ReactNode
  collectionSlug?: string
  globalSlug?: string
  req?: PayloadRequest
  viewType?: ViewTypes
}) => {
  const payload = req?.payload

  if (!payload?.config.branching.enabled || !req.user) {
    return children
  }

  const { branchableCollections, branchableGlobals, scope } = payload.config.branching
  const selected = await scope?.getCurrentScope?.({ req })
  const accessible = selected == null ? await scope?.getAccessibleScopes({ req }) : undefined
  const scopeID = selected ?? (accessible?.length === 1 ? accessible[0] : undefined)
  const branchScope =
    scope && scopeID != null ? { id: scopeID, fieldName: scope.field.name } : undefined
  const activeBranch = resolveBranch({ req })
  const needsScope = Boolean(scope && !branchScope && activeBranch === MAIN_BRANCH)
  const editingSharedContent = Boolean(
    scope &&
    (viewType === 'document' || viewType === 'version') &&
    ((collectionSlug &&
      collectionSlug !== branchesCollectionSlug &&
      !branchableCollections.has(collectionSlug)) ||
      (globalSlug && !branchableGlobals.has(globalSlug))),
  )
  const branches = needsScope ? [] : await getBranchOptions({ branchScope, req })

  return (
    <BranchProvider
      activeBranch={activeBranch}
      branches={branches}
      origin={
        req.url
          ? new URL(req.url, payload.config.serverURL || 'http://payload.local').origin
          : undefined
      }
      scope={branchScope}
      selectorDisabled={needsScope || editingSharedContent}
    >
      {children}
    </BranchProvider>
  )
}

async function getBranchOptions({
  branchScope,
  req,
}: {
  branchScope: BranchContext['scope']
  req: PayloadRequest
}): Promise<BranchOption[]> {
  const { payload } = req
  const { scope } = payload.config.branching
  let branches: BranchOption[] = []
  // Which branches have a merge queued, so the switcher can say so. One small query
  // rather than one per branch — the switcher renders on every admin page.
  let scheduledNames = new Set<string>()

  try {
    const { docs } = await payload.find({
      collection: branchesCollectionSlug,
      depth: 0,
      overrideAccess: false,
      pagination: false,
      req,
      // `id` so the switcher can link to the branch itself, not just switch to it;
      // `status` so a merged-but-open branch can be labelled as one.
      select: { id: true, name: true, status: true },
      sort: 'name',
      user: req.user,
      // Everything except `closed`. A `merged` branch is still a workspace — §16
      // makes merging an event rather than an ending, and the branch returns to
      // `open` the moment it has a change again. Filtering it out here was what
      // made "keep the branch open" a dead end: the branch survived, but there was
      // no way back onto it to use it.
      where: {
        status: { not_equals: 'closed' },
        ...(branchScope ? { [branchScope.fieldName]: { equals: branchScope.id } } : {}),
      },
    })

    branches = docs.reduce<BranchOption[]>((acc, doc) => {
      const name = typeof doc.name === 'string' ? doc.name : undefined

      // `main` is a sentinel rather than a row, so a branch that claims the name
      // would render a duplicate entry alongside the one the selector adds.
      if (name && name !== MAIN_BRANCH) {
        acc.push({
          id: doc.id,
          name,
          isMerged: doc.status === 'merged',
        })
      }

      return acc
    }, [])

    if (branches.length) {
      const { docs: scheduled } = await payload.find({
        collection: 'payload-jobs',
        depth: 0,
        limit: 100,
        overrideAccess: true,
        pagination: false,
        req,
        select: { input: true },
        where: {
          and: [
            { taskSlug: { equals: 'scheduleMerge' } },
            ...(scope ? [{ 'input.branchID': { in: branches.map(({ id }) => String(id)) } }] : []),
            { waitUntil: { greater_than: new Date() } },
          ],
        },
      })

      scheduledNames = new Set(
        scheduled
          .map((job) => (job as { input?: { branch?: string } }).input?.branch)
          .filter((value): value is string => Boolean(value)),
      )

      branches = branches.map((option) => ({
        ...option,
        isScheduled: scheduledNames.has(option.name),
      }))
    }
  } catch (_err) {
    // Discovery and schedule metadata are optional. A failure must not change the
    // branch that produced the rendered content or discard already loaded choices.
  }

  return branches
}
