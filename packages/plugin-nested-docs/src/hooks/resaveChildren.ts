import type { CollectionAfterChangeHook, JsonObject, PayloadRequest } from 'payload'

import { APIError, ValidationError } from 'payload'

import type { NestedDocsPluginConfig } from '../types.js'

import { canOverrideBreadcrumbAccess, getRefreshRequest } from '../utilities/breadcrumbAccess.js'
import { populateBreadcrumbs } from '../utilities/populateBreadcrumbs.js'

export const resaveChildren =
  (pluginConfig: NestedDocsPluginConfig): CollectionAfterChangeHook =>
  async ({ collection, doc, overrideAccess, req }) => {
    if (collection?.versions?.drafts && doc._status !== 'published') {
      // If the parent is a draft, don't resave children
      return
    }

    try {
      await resaveChildrenOf({
        collection,
        overrideAccess: canOverrideBreadcrumbAccess({
          overrideAccess: pluginConfig.overrideAccess || overrideAccess,
          req,
        }),
        parentID: doc.id,
        pluginConfig,
        req,
      })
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

      // Some children are missing their new breadcrumbs, so the caller has to know. A transaction
      // undoes the whole save; without one the parent's change and the children already saved stay,
      // and saving the parent again fixes the rest.
      throw err
    }

    return undefined
  }

/**
 * Saves the children of a document whose breadcrumbs change. Saving a child runs the hook for its
 * own children; under a child that is not saved this walks on by itself, so a descendant whose
 * breadcrumbs are stale (`generateURL` reads a document further up, or an earlier re-save stopped
 * part way without a transaction) is still fixed.
 */
const resaveChildrenOf = async ({
  collection,
  overrideAccess,
  parentID,
  pluginConfig,
  req,
}: {
  collection: Parameters<CollectionAfterChangeHook>[0]['collection']
  /** Whether children and ancestors are read past the access of the user who started the save. */
  overrideAccess: boolean
  parentID: number | string
  pluginConfig: NestedDocsPluginConfig
  req: PayloadRequest
}): Promise<void> => {
  const parentSlug = pluginConfig?.parentFieldSlug || 'parent'

  const initialDraftChildren = await req.payload.find({
    collection: collection.slug,
    depth: 0,
    disableErrors: true,
    draft: true,
    limit: 0,
    locale: req.locale,
    overrideAccess,
    req,
    where: {
      [parentSlug]: {
        equals: parentID,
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
    overrideAccess,
    req,
    where: {
      [parentSlug]: {
        equals: parentID,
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

  const breadcrumbsFieldName = pluginConfig.breadcrumbsFieldSlug || 'breadcrumbs'

  // A child's snapshots come oldest first. Once one is written it becomes the latest version, so
  // every newer one (a pending draft) is written again after it to stay the latest.
  const writtenChildIDs = new Set<string>()
  // Read before the first write, as a failed operation removes the transaction from the request.
  const hasTransaction = Boolean(await req.transactionID)
  let failure: { childID: string; error: unknown } | undefined

  for (const child of sortedChildren) {
    const childID = String(child.id)

    if (failure && failure.childID !== childID) {
      break
    }

    try {
      const isDraft = child._status !== 'published'
      const storedBreadcrumbs = comparableBreadcrumbs(child[breadcrumbsFieldName])

      const data = await populateBreadcrumbs({
        breadcrumbsFieldName,
        collection,
        data: child,
        generateLabel: pluginConfig.generateLabel,
        generateURL: pluginConfig.generateURL,
        overrideAccess,
        parentFieldName: pluginConfig.parentFieldSlug,
        req,
      })

      if (
        writtenChildIDs.has(childID) ||
        storedBreadcrumbs !== comparableBreadcrumbs(data[breadcrumbsFieldName])
      ) {
        writtenChildIDs.add(childID)
        await req.payload.update({
          id: child.id,
          collection: collection.slug,
          data,
          depth: 0,
          draft: isDraft,
          locale: req.locale,
          overrideAccess: true,
          req: getRefreshRequest({ overrideAccess, req }),
        })
      } else if (!collection.versions?.drafts || !isDraft) {
        // The hook does not walk under a draft, so neither does this.
        await resaveChildrenOf({
          collection,
          overrideAccess,
          parentID: child.id,
          pluginConfig,
          req,
        })
      }
    } catch (error: unknown) {
      // Without a transaction the child may be written although its own children failed, so its
      // pending draft is still written after it. With one everything is undone, and another write
      // would land outside of it.
      if (hasTransaction || !writtenChildIDs.has(childID)) {
        throw error
      }

      failure ??= { childID, error }
    }
  }

  if (failure) {
    throw failure.error
  }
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
