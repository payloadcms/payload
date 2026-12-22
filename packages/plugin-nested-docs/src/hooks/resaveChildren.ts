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
    const hasDrafts = Boolean(collection.versions?.drafts)

    if (hasDrafts && doc._status !== 'published') {
      // If the parent is a draft, don't resave children
      return
    }

    const breadcrumbSlug = pluginConfig.breadcrumbsFieldSlug || 'breadcrumbs'
    const parentSlug = pluginConfig.parentFieldSlug || 'parent'
    const overrideBreadcrumbAccess = canOverrideBreadcrumbAccess({
      overrideAccess: pluginConfig.overrideAccess || overrideAccess,
      req,
    })

    const transactionID = await req.transactionID
    const query = {
      collection: collection.slug,
      depth: 0,
      disableErrors: true,
      limit: 0,
      locale: req.locale,
      overrideAccess: overrideBreadcrumbAccess,
      req,
    } as const

    const findChildren = async (parentIDs: Set<number | string>) => {
      const byParent = { [parentSlug]: { in: [...parentIDs] } }
      const { docs } = await req.payload.find({
        ...query,
        draft: false,
        where: hasDrafts ? { ...byParent, _status: { equals: 'published' } } : byParent,
      })
      const children = new Map<number | string, { draft?: JsonObject; published?: JsonObject }>()

      for (const child of docs) {
        children.set(child.id, { published: child })
      }

      if (hasDrafts) {
        // A pending move can put the draft under a different parent, even at a different depth.
        const byParentOrID = children.size
          ? { or: [byParent, { id: { in: [...children.keys()] } }] }
          : byParent
        const { docs: drafts } = await req.payload.find({
          ...query,
          draft: true,
          where: { and: [byParentOrID, { _status: { equals: 'draft' } }] },
        })

        for (const draft of drafts) {
          children.set(draft.id, { ...children.get(draft.id), draft })
        }
      }

      return children
    }

    const prepareChild = async ({
      child,
      force = false,
    }: {
      child: JsonObject
      force?: boolean
    }) => {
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

      if (force || !hasSameBreadcrumbs({ next: data[breadcrumbSlug], previous })) {
        return data
      }
    }

    const handleError = (err: unknown) => {
      // A nested save has already translated the validation error for the caller.
      if (err instanceof ChildValidationError) {
        throw err
      }

      req.payload.logger.error(
        'Nested Docs plugin encountered an error while re-saving a child document.',
      )
      req.payload.logger.error(err)

      if (err instanceof ValidationError && err.data?.errors?.length) {
        throw new ChildValidationError()
      }

      // Both reads and writes can roll back the shared request. Never resume in a new transaction.
      if (transactionID != null && req.transactionID !== transactionID) {
        throw err
      }
    }

    const root = new Set<number | string>([doc.id])
    const pending = [root]

    while (pending.length) {
      const parentIDs = pending.pop()!
      let children

      try {
        children = await findChildren(parentIDs)
      } catch (err: unknown) {
        // Direct child lookups have always been part of the initiating save.
        if (parentIDs === root) {
          throw err
        }

        handleError(err)

        // A single read hook can reject the entire batch. Isolate the affected branch.
        if (parentIDs.size > 1) {
          for (const id of parentIDs) {
            pending.push(new Set([id]))
          }
        }

        continue
      }

      const next = new Set<number | string>()

      for (const { draft, published } of children.values()) {
        try {
          const publishedUpdate = published && (await prepareChild({ child: published }))

          // A saved published child visits its descendants through its own afterChange hook.
          if (published && !publishedUpdate) {
            next.add(published.id)
          }

          // Prepare both versions before writing either. A failed generator must not hide a draft.
          const draftParentID = draft && getDocumentID({ value: draft[parentSlug] })
          const isDraftChild = draftParentID !== undefined && parentIDs.has(draftParentID)
          const draftUpdate =
            draft && (publishedUpdate || isDraftChild)
              ? await prepareChild({ child: draft, force: Boolean(publishedUpdate) })
              : undefined

          // Keep a pending draft latest, even when it has moved to another parent.
          for (const data of [publishedUpdate, draftUpdate]) {
            if (!data) {
              continue
            }

            await req.payload.update({
              id: data.id,
              collection: collection.slug,
              data,
              depth: 0,
              draft: data._status !== 'published',
              locale: req.locale,
              req: getMaintenanceRequest({ overrideAccess: overrideBreadcrumbAccess, req }),
            })
          }
        } catch (err: unknown) {
          handleError(err)
        }
      }

      if (next.size) {
        pending.push(next)
      }
    }

    return undefined
  }

class ChildValidationError extends APIError {
  constructor() {
    super('Could not publish or save changes: One or more children are invalid.', 400)
  }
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
