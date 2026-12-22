import type {
  CollectionAfterChangeHook,
  CollectionBeforeChangeHook,
  JsonObject,
  PaginatedDocs,
  PayloadRequest,
  TypedLocale,
  TypeWithID,
  Where,
} from 'payload'

import { APIError, isolateObjectProperty, ValidationError } from 'payload'

import type { NestedDocsPluginConfig } from '../types.js'

import { canOverrideBreadcrumbAccess, getRefreshRequest } from '../utilities/breadcrumbAccess.js'
import { getDocumentID } from '../utilities/getParents.js'
import { refreshBreadcrumbs } from '../utilities/refreshBreadcrumbs.js'

export const resaveChildren = ({
  generateBreadcrumbs,
  pluginConfig,
}: {
  generateBreadcrumbs: CollectionBeforeChangeHook
  pluginConfig: NestedDocsPluginConfig
}): CollectionAfterChangeHook =>
  async function refreshChildren({
    collection,
    data,
    doc,
    operation,
    overrideAccess,
    previousDoc,
    req,
  }) {
    if (collection?.versions?.drafts && (doc._status ?? data._status) !== 'published') {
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
    const hasSharedParent =
      localization &&
      operation === 'update' &&
      !collection.flattenedFields.find((field) => field.name === parentSlug)?.localized &&
      collection.flattenedFields.find((field) => field.name === breadcrumbSlug)?.localized

    const submittedParentID = getDocumentID({ value: data[parentSlug] })
    let parentID = parentSlug in doc ? getDocumentID({ value: doc[parentSlug] }) : submittedParentID

    // A field hook can change the submitted parent, and afterRead can change the response.
    if (hasSharedParent && parentSlug in data && parentID !== submittedParentID) {
      const stored = await req.payload.db.findOne<JsonObject & TypeWithID>({
        collection: collection.slug,
        req,
        select: { [parentSlug]: true },
        where: { id: { equals: doc.id } },
      })

      if (!stored) {
        throw new APIError(req.t('general:documentModified'), 409)
      }

      parentID = getDocumentID({ value: stored[parentSlug] })
    }

    const parentChanged = getDocumentID({ value: previousDoc?.[parentSlug] }) !== parentID
    const sharedMove = hasSharedParent && (parentChanged || previousDoc._status === 'draft')

    // Descendants can have translations that the moved document does not.
    const locales = [req.locale]
    if (sharedMove) {
      for (const locale of localization.localeCodes) {
        if (locale !== req.locale) {
          locales.push(locale as TypedLocale)
        }
      }
    }

    const fallbackLocale = sharedMove ? false : undefined
    const requests = locales.map((locale) => {
      if (!sharedMove) {
        return req
      }

      const localReq = isolateObjectProperty(req, ['locale', 'fallbackLocale', 'context', 'file'])
      localReq.context = { ...req.context }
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
      const trail: JsonObject[] | undefined = child[breadcrumbSlug]

      if (!trail?.length) {
        // Field access may hide an existing translation. Check the readable document internally.
        return !overrideBreadcrumbAccess
      }

      if (locale === req.locale || previousDoc._status === 'draft') {
        return true
      }

      // The draft may already have the new parent while the published path is stale.
      // A previous editor may not have been able to read the moved ancestor.
      const index = trail.findIndex((row) => getDocumentID({ value: row.doc }) === doc.id)

      return index < 0 || getDocumentID({ value: trail[index - 1]?.doc }) !== parentID
    }

    // The traversal already visits each descendant. Do not restart it from its own notification.
    const afterChange = collection.hooks.afterChange.filter((hook) => hook !== refreshChildren)
    const visited = new Set<number | string>([doc.id])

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
        const drafts: PaginatedDocs<JsonObject> | undefined = collection.versions?.drafts
          ? await req.payload.find({ ...query, draft: true })
          : undefined

        const refreshReq = getRefreshRequest({ overrideAccess: overrideBreadcrumbAccess, req })

        if (sharedMove) {
          // A draft can have a different parent or be the only readable copy.
          const children = new Map<number | string, { live?: JsonObject; version?: JsonObject }>()

          for (const live of docs) {
            children.set(live.id, { live })
          }

          for (const version of drafts?.docs || []) {
            children.set(version.id, { ...children.get(version.id), version })
          }

          const refresh = ({ child, isVersion }: { child?: JsonObject; isVersion: boolean }) => {
            if (
              child &&
              (isVersion || child._status !== 'draft') &&
              needsRefresh({ child, locale: req.locale })
            ) {
              // Keep draft hooks from overwriting context for the live notification.
              const copyReq = isolateObjectProperty(refreshReq, 'context')
              copyReq.context = { ...refreshReq.context }

              return refreshBreadcrumbs({
                afterChange,
                breadcrumbSlug,
                child,
                collection,
                generateBreadcrumbs,
                isVersion,
                req: copyReq,
              })
            }
          }

          for (const [id, { live, version }] of children) {
            // Include draft-only branches, even when this translation is missing.
            if (!visited.has(id)) {
              parents.add(id)
            }

            // Hooks can read the latest version, so finish both writes for this child first.
            const notifyLive = await refresh({ child: live, isVersion: false })
            const notifyDraft = await refresh({ child: version, isVersion: true })

            await notifyLive?.()
            await notifyDraft?.()
          }

          continue
        }

        for (const [isVersion, children] of [
          [false, docs],
          [true, drafts?.docs || []],
        ] as const) {
          for (const child of children) {
            if (isVersion === (child._status === 'draft')) {
              try {
                await req.payload.update({
                  id: child.id,
                  collection: collection.slug,
                  data: await generateBreadcrumbs({
                    collection,
                    context: refreshReq.context,
                    data: child,
                    operation: 'update',
                    overrideAccess: overrideBreadcrumbAccess,
                    req: refreshReq,
                  }),
                  depth: 0,
                  draft: child._status !== 'published',
                  overrideAccess: true,
                  req: refreshReq,
                })
              } catch (err) {
                if (err instanceof ValidationError) {
                  throw err
                }
                req.payload.logger.error({
                  err,
                  msg: 'Nested Docs plugin encountered an error while re-saving a child document.',
                })
                return []
              }
            }
          }
        }
      }

      for (const id of parents) {
        visited.add(id)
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
