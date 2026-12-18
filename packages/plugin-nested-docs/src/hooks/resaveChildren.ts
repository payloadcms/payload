import type {
  CollectionAfterChangeHook,
  JsonObject,
  PaginatedDocs,
  PayloadRequest,
  TypedLocale,
  Where,
} from 'payload'

import { APIError, isolateObjectProperty, ValidationError } from 'payload'
import { hasLocalizeStatusEnabled } from 'payload/shared'

import type { NestedDocsPluginConfig } from '../types.js'

import {
  canOverrideBreadcrumbAccess,
  getMaintenanceRequest,
} from '../utilities/breadcrumbAccess.js'
import { getDocumentID } from '../utilities/getParents.js'
import { populateBreadcrumbs } from '../utilities/populateBreadcrumbs.js'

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
    const shouldCheckTranslations =
      localization &&
      operation === 'update' &&
      (hasParentChanged || previousDoc._status === 'draft') &&
      !collection.flattenedFields.find((field) => field.name === parentSlug)?.localized &&
      collection.flattenedFields.find((field) => field.name === breadcrumbSlug)?.localized

    const locales = [req.locale]
    if (shouldCheckTranslations) {
      // On publication previousDoc may already contain the draft's new parent.
      // Only resave existing translations whose stored parent is out of date.
      const translated: JsonObject | null = await req.payload.findByID({
        id: doc.id,
        collection: collection.slug,
        depth: 0,
        disableErrors: true,
        draft: true,
        fallbackLocale: false,
        locale: 'all',
        overrideAccess: overrideBreadcrumbAccess,
        req: isolateObjectProperty(req, ['locale', 'fallbackLocale', 'context']),
        select: { [breadcrumbSlug]: true },
      })

      for (const locale of localization.localeCodes) {
        const trail = translated?.[breadcrumbSlug]?.[locale]
        if (
          locale !== req.locale &&
          trail?.length &&
          getDocumentID({ value: trail.at(-2)?.doc }) !== parentID
        ) {
          locales.push(locale as TypedLocale)
        }
      }
    }

    const isSharedMove = shouldCheckTranslations && (hasParentChanged || locales.length > 1)
    const fallbackLocale = isSharedMove ? false : undefined
    const requests = locales.map((locale) => {
      if (!isSharedMove) {
        return req
      }

      const localReq = isolateObjectProperty(req, ['locale', 'fallbackLocale', 'context'])
      localReq.context = { ...req.context, nestedDocsMove: collection.slug }
      localReq.locale = locale
      localReq.fallbackLocale = false
      return localReq
    })

    const resave = async ({ requests, where }: { requests: PayloadRequest[]; where: Where }) => {
      const published = []
      const drafts = []

      // Read every locale before writing. A pending draft can have a different
      // parent, so also look up drafts by the IDs of the published children.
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
        for (const child of docs) {
          if (child._status !== 'draft' && (!isSharedMove || child[breadcrumbSlug]?.length)) {
            published.push({ child, req })
          }
        }

        if (collection.versions?.drafts) {
          const { docs: latest }: PaginatedDocs<JsonObject> = await req.payload.find({
            ...query,
            draft: true,
            where:
              isSharedMove && docs.length
                ? { or: [where, { id: { in: docs.map(({ id }) => id) } }] }
                : where,
          })
          for (const child of latest) {
            if (child._status === 'draft' && (!isSharedMove || child[breadcrumbSlug]?.length)) {
              drafts.push({ child, req })
            }
          }
        }
      }

      // With a shared status, a regular publish also writes pending translations.
      // A single-locale publish creates a snapshot, so only use it for existing drafts.
      const sharedDraftIDs =
        isSharedMove && !hasLocalizeStatusEnabled(collection)
          ? new Set(drafts.map(({ child }) => child.id))
          : undefined

      // Published and draft copies can share a timestamp. Save pending drafts last.
      try {
        for (const { child, req } of [...published, ...drafts]) {
          const isDraft = child._status !== 'published'

          await req.payload.update({
            id: child.id,
            collection: collection.slug,
            data: await populateBreadcrumbs({
              breadcrumbsFieldName: breadcrumbSlug,
              collection,
              data: child,
              generateLabel: pluginConfig.generateLabel,
              generateURL: pluginConfig.generateURL,
              overrideAccess: overrideBreadcrumbAccess,
              parentFieldName: parentSlug,
              req,
            }),
            depth: 0,
            draft: isDraft,
            fallbackLocale,
            publishSpecificLocale:
              !isDraft && sharedDraftIDs?.has(child.id) ? (req.locale ?? undefined) : undefined,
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
      }

      return isSharedMove ? [...new Set(published.map(({ child }) => child.id))] : []
    }

    if (requests.length > 1) {
      await resave({ requests: requests.slice(1), where: { id: { equals: doc.id } } })
    }

    // On a shared move, visit each level once instead of recursing per locale.
    let parents = [doc.id]
    do {
      parents = await resave({ requests, where: { [parentSlug]: { in: parents } } })
    } while (parents.length)
  }
