import type {
  CollectionAfterChangeHook,
  JsonObject,
  PaginatedDocs,
  PayloadRequest,
  TypedLocale,
  Where,
} from 'payload'

import { APIError, isolateObjectProperty, updateByIDOperation, ValidationError } from 'payload'

import type { NestedDocsPluginConfig } from '../types.js'

import {
  canOverrideBreadcrumbAccess,
  getMaintenanceRequest,
} from '../utilities/breadcrumbAccess.js'
import { getDocumentID } from '../utilities/getParents.js'

export const resaveChildren =
  (pluginConfig: NestedDocsPluginConfig): CollectionAfterChangeHook =>
  async ({ collection, doc, operation, overrideAccess, previousDoc, req }) => {
    if (req.context?.nestedDocsMove === collection.slug) {
      return
    }

    if (collection?.versions?.drafts && doc._status !== 'published') {
      // If the parent is a draft, don't resave children
      return
    }

    const parentSlug = pluginConfig.parentFieldSlug || 'parent'
    const breadcrumbSlug = pluginConfig.breadcrumbsFieldSlug || 'breadcrumbs'
    const overrideBreadcrumbAccess = canOverrideBreadcrumbAccess({
      overrideAccess: pluginConfig.overrideAccess || overrideAccess,
      req,
    })

    const { localization } = req.payload.config
    const parentID = getDocumentID({ value: doc[parentSlug] })
    const hasParentChanged = getDocumentID({ value: previousDoc?.[parentSlug] }) !== parentID
    const isSharedMove =
      localization &&
      operation === 'update' &&
      (hasParentChanged || previousDoc._status === 'draft') &&
      !collection.flattenedFields.find((field) => field.name === parentSlug)?.localized &&
      collection.flattenedFields.find((field) => field.name === breadcrumbSlug)?.localized

    // Descendants can have translations that the moved document does not.
    const locales = [req.locale]
    if (isSharedMove) {
      for (const locale of localization.localeCodes) {
        if (locale !== req.locale) {
          locales.push(locale as TypedLocale)
        }
      }
    }

    const fallbackLocale = isSharedMove ? false : undefined
    const requests = locales.map((locale) => {
      if (!isSharedMove) {
        return req
      }

      const localReq = isolateObjectProperty(req, ['locale', 'fallbackLocale', 'context', 'file'])
      localReq.context = { ...req.context, nestedDocsMove: collection.slug }
      localReq.file = undefined
      localReq.locale = locale
      localReq.fallbackLocale = false
      return localReq
    })

    const needsRefresh = ({
      child,
      locale,
    }: {
      child: JsonObject
      locale: PayloadRequest['locale']
    }) => {
      if (!isSharedMove) {
        return true
      }

      const trail: JsonObject[] | undefined = child[breadcrumbSlug]
      if (!trail?.length) {
        return false
      }

      if (locale === req.locale) {
        return true
      }

      // The draft may already have the new parent while the published path is stale.
      const index = trail.findIndex((row) => getDocumentID({ value: row.doc }) === doc.id)
      return index >= 0 && getDocumentID({ value: trail[index - 1]?.doc }) !== parentID
    }

    const resave = async ({ requests, where }: { requests: PayloadRequest[]; where: Where }) => {
      const parents = new Set<number | string>()

      for (const req of requests) {
        const query = {
          collection: collection.slug,
          depth: 0,
          disableErrors: true,
          fallbackLocale,
          limit: 0,
          overrideAccess: overrideBreadcrumbAccess,
          req,
          where,
        } as const
        const { docs }: PaginatedDocs<JsonObject> = await req.payload.find({
          ...query,
          draft: false,
        })
        const latest = new Map<number | string, JsonObject>()
        if (collection.versions?.drafts) {
          const result: PaginatedDocs<JsonObject> = await req.payload.find({
            ...query,
            draft: true,
            where:
              isSharedMove && docs.length
                ? { or: [where, { id: { in: docs.map(({ id }) => id) } }] }
                : where,
          })
          for (const child of result.docs) {
            latest.set(child.id, child)
          }
        }

        const refresh = async ({ child }: { child: JsonObject }) => {
          // The beforeChange hook rebuilds breadcrumbs from the latest document.
          // Replaying the search result here would overwrite intervening edits.
          await req.payload.update({
            id: child.id,
            collection: collection.slug,
            data: isSharedMove ? { _status: child._status } : child,
            depth: 0,
            draft: child._status !== 'published',
            fallbackLocale,
            req: getMaintenanceRequest({ overrideAccess: overrideBreadcrumbAccess, req }),
          })
        }

        for (const child of docs) {
          if (child._status === 'draft') {
            continue
          }
          if (isSharedMove) {
            parents.add(child.id)
          }
          if (!needsRefresh({ child, locale: req.locale })) {
            continue
          }
          if (
            isSharedMove &&
            collection.versions?.drafts &&
            latest.get(child.id)?._status !== 'published'
          ) {
            // Read and update only the live copy. A normal publish can replace a
            // pending draft (even one the caller cannot read) and prune its version.
            // Keep the hooks, but disable versioning for this operation alone.
            await updateByIDOperation({
              id: child.id,
              collection: {
                ...req.payload.collections[collection.slug],
                config: { ...collection, versions: undefined },
              },
              data: { _status: 'published' },
              depth: 0,
              overrideAccess: true,
              req: getMaintenanceRequest({ overrideAccess: overrideBreadcrumbAccess, req }),
            })
          } else {
            await refresh({ child })
          }
        }

        for (const child of latest.values()) {
          if (child._status === 'draft' && needsRefresh({ child, locale: req.locale })) {
            await refresh({ child })
          }
        }
      }

      return [...parents]
    }

    try {
      if (requests.length > 1) {
        await resave({ requests: requests.slice(1), where: { id: { equals: doc.id } } })
      }

      // Walk readable parent links even when an intermediate translation is missing.
      let parents = [doc.id]
      do {
        parents = await resave({ requests, where: { [parentSlug]: { in: parents } } })
      } while (parents.length)
    } catch (err: unknown) {
      if (err instanceof ValidationError && err.data?.errors?.length) {
        throw new APIError(
          'Could not publish or save changes: One or more children are invalid.',
          400,
        )
      }
      throw err
    }
  }
