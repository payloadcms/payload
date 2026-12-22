import type { CollectionAfterChangeHook, JsonObject } from 'payload'

import { APIError, ValidationError } from 'payload'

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
    const parentSlug = pluginConfig.parentFieldSlug || 'parent'
    const overrideBreadcrumbAccess = canOverrideBreadcrumbAccess({
      overrideAccess: pluginConfig.overrideAccess || overrideAccess,
      req,
    })

    const findChildren = async ({ parentIDs }: { parentIDs: (number | string)[] }) => {
      const query = {
        collection: collection.slug,
        depth: 0,
        disableErrors: true,
        limit: 0,
        locale: req.locale,
        overrideAccess: overrideBreadcrumbAccess,
        req,
        where: { [parentSlug]: { in: parentIDs } },
      } as const
      const drafts = collection.versions?.drafts
        ? await req.payload.find({ ...query, draft: true })
        : undefined
      const draftChildren = drafts?.docs.filter((child) => child._status === 'draft') || []
      const publishedChildren = await req.payload.find({ ...query, draft: false })

      const childrenById = [...draftChildren, ...publishedChildren.docs].reduce<
        Record<string, JsonObject[]>
      >((acc, child) => {
        acc[child.id] = acc[child.id] || []
        acc[child.id]!.push(child)
        return acc
      }, {})

      return Object.values(childrenById).flatMap((group) => {
        return group.sort((a, b) => {
          if (a.updatedAt !== b.updatedAt) {
            return a.updatedAt > b.updatedAt ? 1 : -1
          }
          return a._status === 'published' ? 1 : -1
        })
      })
    }

    let parentIDs: (number | string)[] = [doc.id]

    while (parentIDs.length) {
      const children = await findChildren({ parentIDs })
      let lastSavedID: number | string | undefined

      parentIDs = []

      try {
        for (const child of children) {
          // populateBreadcrumbs replaces the array on the supplied child.
          const previous = child[breadcrumbSlug]
          const data = await populateBreadcrumbs({
            breadcrumbsFieldName: breadcrumbSlug,
            collection,
            data: child,
            generateLabel: pluginConfig.generateLabel,
            generateURL: pluginConfig.generateURL,
            overrideAccess: overrideBreadcrumbAccess,
            parentFieldName: parentSlug,
            req,
          })

          // Once a version is saved, write the following one too so a newer draft stays latest.
          if (
            lastSavedID !== child.id &&
            hasSameBreadcrumbs({ next: data[breadcrumbSlug], previous })
          ) {
            // A custom generator can use an ancestor only in a deeper descendant's trail.
            if (!collection.versions?.drafts || child._status === 'published') {
              parentIDs.push(child.id)
            }

            continue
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

          lastSavedID = child.id
        }
      } catch (err: unknown) {
        req.payload.logger.error(
          `Nested Docs plugin encountered an error while re-saving a child document.`,
        )
        req.payload.logger.error(err)

        if (err instanceof ValidationError && err.data?.errors?.length) {
          throw new APIError(
            'Could not publish or save changes: One or more children are invalid.',
            400,
          )
        }

        break
      }
    }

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
