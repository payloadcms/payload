import type { CollectionAfterChangeHook, JsonObject } from 'payload'

import { APIError, ValidationError } from 'payload'

import type { NestedDocsPluginConfig } from '../types.js'

import {
  canOverrideBreadcrumbAccess,
  getMaintenanceRequest,
} from '../utilities/breadcrumbAccess.js'
import { populateBreadcrumbs } from '../utilities/populateBreadcrumbs.js'

export const resaveChildren =
  (pluginConfig: NestedDocsPluginConfig): CollectionAfterChangeHook =>
  async ({ collection, doc, overrideAccess, req }) => {
    if (collection?.versions?.drafts && doc._status !== 'published') {
      // If the parent is a draft, don't resave children
      return
    }

    const parentSlug = pluginConfig?.parentFieldSlug || 'parent'
    const overrideBreadcrumbAccess = canOverrideBreadcrumbAccess({
      overrideAccess: pluginConfig.overrideAccess || overrideAccess,
      req,
    })

    const initialDraftChildren = await req.payload.find({
      collection: collection.slug,
      depth: 0,
      disableErrors: true,
      draft: true,
      limit: 0,
      locale: req.locale,
      overrideAccess: overrideBreadcrumbAccess,
      req,
      where: {
        [parentSlug]: {
          equals: doc.id,
        },
      },
    })

    const draftChildren = initialDraftChildren.docs.filter((child) => child._status === 'draft')

    const publishedChildren = await req.payload.find({
      collection: collection.slug,
      depth: 0,
      disableErrors: true,
      draft: false,
      limit: 0,
      locale: req.locale,
      overrideAccess: overrideBreadcrumbAccess,
      req,
      where: {
        [parentSlug]: {
          equals: doc.id,
        },
      },
    })

    const childrenById = [...draftChildren, ...publishedChildren.docs].reduce<
      Record<string, JsonObject[]>
    >((acc, child) => {
      acc[child.id] = acc[child.id] || []
      acc[child.id]!.push(child)
      return acc
    }, {})

    const sortedChildren = Object.values(childrenById).flatMap((group: JsonObject[]) => {
      return group.sort((a, b) => {
        if (a.updatedAt !== b.updatedAt) {
          return a.updatedAt > b.updatedAt ? 1 : -1
        }
        return a._status === 'published' ? 1 : -1
      })
    })

    if (sortedChildren.length) {
      try {
        for (const child of sortedChildren) {
          const isDraft = child._status !== 'published'

          await req.payload.update({
            id: child.id,
            collection: collection.slug,
            data: await populateBreadcrumbs({
              breadcrumbsFieldName: pluginConfig.breadcrumbsFieldSlug,
              collection,
              data: child,
              generateLabel: pluginConfig.generateLabel,
              generateURL: pluginConfig.generateURL,
              overrideAccess: overrideBreadcrumbAccess,
              parentFieldName: pluginConfig.parentFieldSlug,
              req,
            }),
            depth: 0,
            draft: isDraft,
            locale: req.locale,
            req: getMaintenanceRequest({ overrideAccess: overrideBreadcrumbAccess, req }),
          })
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

        // Anything else has to propagate too. A failed child update has already
        // killed the transaction the whole cascade shares, so swallowing here
        // does not salvage the parent write. It only stops the caller from
        // being told the write was discarded. Two ways to land in this branch:
        // a non-validation failure (a database error), and a cascade deeper
        // than one level, where the throw above has already turned the
        // grandchild's ValidationError into an APIError that the next
        // ancestor's `instanceof` check no longer recognises.
        throw err
      }
    }

    return undefined
  }
