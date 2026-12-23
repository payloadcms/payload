import type { CollectionAfterChangeHook, JsonObject } from 'payload'

import { APIError, killTransaction, ValidationError } from 'payload'

import type { Breadcrumb, NestedDocsPluginConfig } from '../types.js'

import {
  canOverrideBreadcrumbAccess,
  getMaintenanceRequest,
} from '../utilities/breadcrumbAccess.js'
import { getDocumentID } from '../utilities/getParents.js'
import { populateBreadcrumbs } from '../utilities/populateBreadcrumbs.js'

export const resaveChildren =
  (pluginConfig: NestedDocsPluginConfig): CollectionAfterChangeHook =>
  async ({ collection, doc, overrideAccess, req }) => {
    if (collection?.versions?.drafts && doc._status !== 'published') {
      // If the parent is a draft, don't resave children
      return
    }

    const breadcrumbSlug = pluginConfig.breadcrumbsFieldSlug || 'breadcrumbs'
    const parentSlug = pluginConfig?.parentFieldSlug || 'parent'
    const overrideBreadcrumbAccess = canOverrideBreadcrumbAccess({
      overrideAccess: pluginConfig.overrideAccess || overrideAccess,
      req,
    })

    const transactionID = req.transactionID

    // Nested Docs installs the first beforeChange hook. Other hooks can veto a branch.
    const hasCustomBeforeChange = collection.hooks.beforeChange.length > 1

    // Return true only when a repair must go through the skipped parent's save hooks.
    const refreshChildren = async (parent: JsonObject): Promise<boolean> => {
      const isSkippedParent = parent !== doc
      const query = {
        collection: collection.slug,
        depth: 0,
        disableErrors: true,
        limit: 0,
        locale: req.locale,
        overrideAccess: overrideBreadcrumbAccess,
        req,
        where: { [parentSlug]: { equals: parent.id } },
      } as const

      const initialDraftChildren = await req.payload.find({ ...query, draft: true })
      const draftChildren = initialDraftChildren.docs.filter((child) => child._status === 'draft')
      const publishedChildren = await req.payload.find({ ...query, draft: false })

      const childrenById = [...draftChildren, ...publishedChildren.docs].reduce<
        Record<string, JsonObject[]>
      >((acc, child) => {
        acc[child.id] = acc[child.id] || []
        acc[child.id]!.push(child)
        return acc
      }, {})

      const sortedChildren = Object.values(childrenById).map((group: JsonObject[]) => {
        return group.sort((a, b) => {
          if (a.updatedAt !== b.updatedAt) {
            return a.updatedAt > b.updatedAt ? 1 : -1
          }
          return a._status === 'published' ? 1 : -1
        })
      })

      try {
        for (const versions of sortedChildren) {
          // A moved draft can have a published copy under another parent.
          let shouldSave = versions.length === 1 && versions[0]?._status === 'draft'

          for (const child of versions) {
            // populateBreadcrumbs replaces the array on the supplied child.
            const previous = child[breadcrumbSlug]
            const data = await populateBreadcrumbs({
              breadcrumbsFieldName: breadcrumbSlug,
              collection,
              data: child,
              generateLabel: pluginConfig.generateLabel,
              generateURL: pluginConfig.generateURL,
              // The parent query still identifies the relationship if afterRead omitted it.
              originalDoc: { [parentSlug]: parent.id },
              overrideAccess: overrideBreadcrumbAccess,
              parentFieldName: pluginConfig.parentFieldSlug,
              req,
            })
            const next: Breadcrumb[] = data[breadcrumbSlug]

            // The skipped parent may have moved since discovery. Leave its new branch alone.
            if (
              isSkippedParent &&
              !hasSameBreadcrumbs({ next: next.slice(0, -1), previous: parent[breadcrumbSlug] })
            ) {
              continue
            }

            if (!shouldSave && hasSameBreadcrumbs({ next, previous })) {
              if (collection.versions?.drafts && child._status !== 'published') {
                continue
              }

              const shouldSaveParent = await refreshChildren(child)

              // A generator error is local to this branch, but a rollback stops all writes.
              if (transactionID && !req.transactionID) {
                return false
              }

              if (!shouldSaveParent) {
                continue
              }
            }

            if (isSkippedParent && hasCustomBeforeChange) {
              return true
            }

            await req.payload.update({
              id: child.id,
              collection: collection.slug,
              data,
              depth: 0,
              draft: child._status !== 'published',
              locale: req.locale,
              req: getMaintenanceRequest({ overrideAccess: overrideBreadcrumbAccess, req }),
            })

            // Keep later versions in Payload's save order so the latest version stays current.
            shouldSave = true
          }
        }

        return false
      } catch (err: unknown) {
        req.payload.logger.error(
          `Nested Docs plugin encountered an error while re-saving a child document.`,
        )
        req.payload.logger.error(err)

        if (err instanceof ValidationError && err.data?.errors?.length) {
          // A skipped update would have rolled back its transaction on validation failure.
          if (isSkippedParent) {
            await killTransaction(req)
          }

          throw new APIError(
            'Could not publish or save changes: One or more children are invalid.',
            400,
          )
        }

        return false
      }
    }

    await refreshChildren(doc)

    return undefined
  }

const hasSameBreadcrumbs = ({
  next,
  previous,
}: {
  next: Breadcrumb[]
  previous?: Breadcrumb[] | null
}): boolean =>
  previous?.length === next.length &&
  next.every((row, index) => {
    const stored = previous[index]

    return (
      getDocumentID({ value: stored?.doc }) === row.doc &&
      stored?.label === row.label &&
      (stored?.url ?? null) === (row.url ?? null)
    )
  })
