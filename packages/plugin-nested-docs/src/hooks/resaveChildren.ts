import type { CollectionAfterChangeHook, JsonObject } from 'payload'

import { APIError, ValidationError } from 'payload'

import type { NestedDocsPluginConfig } from '../types.js'

import { populateBreadcrumbs } from '../utilities/populateBreadcrumbs.js'

export const resaveChildren =
  (pluginConfig: NestedDocsPluginConfig): CollectionAfterChangeHook =>
  async ({ collection, doc, req }) => {
    if (collection?.versions?.drafts && doc._status !== 'published') {
      // If the parent is a draft, don't resave children
      return
    }

    const parentSlug = pluginConfig?.parentFieldSlug || 'parent'

    const initialDraftChildren = await req.payload.find({
      collection: collection.slug,
      depth: 0,
      draft: true,
      limit: 0,
      locale: req.locale,
      overrideAccess: true,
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
      draft: false,
      limit: 0,
      locale: req.locale,
      overrideAccess: true,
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
      const breadcrumbsFieldName = pluginConfig.breadcrumbsFieldSlug || 'breadcrumbs'

      try {
        for (const child of sortedChildren) {
          const isDraft = child._status !== 'published'
          const storedBreadcrumbs = comparableBreadcrumbs(child[breadcrumbsFieldName])

          const data = await populateBreadcrumbs({
            breadcrumbsFieldName,
            collection,
            data: child,
            generateLabel: pluginConfig.generateLabel,
            generateURL: pluginConfig.generateURL,
            parentFieldName: pluginConfig.parentFieldSlug,
            req,
          })

          // Only a child whose breadcrumbs change is saved. Saving one runs this hook for its own
          // children, so an unchanged child would otherwise re-save its whole subtree.
          if (storedBreadcrumbs === comparableBreadcrumbs(data[breadcrumbsFieldName])) {
            continue
          }

          await req.payload.update({
            id: child.id,
            collection: collection.slug,
            data,
            depth: 0,
            draft: isDraft,
            locale: req.locale,
            overrideAccess: true,
            req,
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

        // The parent's change and the children already saved would be kept with the rest
        // missing their new breadcrumbs, so the save fails as a whole.
        throw err
      }
    }

    return undefined
  }

/**
 * The parts of breadcrumbs that `populateBreadcrumbs` sets, as a string to compare.
 */
const comparableBreadcrumbs = (breadcrumbs: unknown): string => {
  if (!Array.isArray(breadcrumbs)) {
    return '[]'
  }

  return JSON.stringify(
    breadcrumbs.map((breadcrumb: unknown) => {
      const part = (key: string): unknown =>
        typeof breadcrumb === 'object' && breadcrumb !== null
          ? Reflect.get(breadcrumb, key)
          : undefined
      const doc = part('doc')
      // `doc` is an id, or the parent document when it was populated.
      const docID = typeof doc === 'object' && doc !== null ? Reflect.get(doc, 'id') : doc

      return [
        typeof docID === 'string' || typeof docID === 'number' ? String(docID) : null,
        part('label') ?? null,
        part('url') ?? null,
      ]
    }),
  )
}
