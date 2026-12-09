import type { SanitizedCollectionConfig } from '../../collections/config/types.js'
import type { AfterReadArgs } from '../../fields/hooks/afterRead/index.js'
import type { SanitizedGlobalConfig } from '../../globals/config/types.js'
import type { JsonObject, PayloadRequest } from '../../types/index.js'

import { afterRead } from '../../fields/hooks/afterRead/index.js'
import { deepCopyObjectSimple } from '../../utilities/deepCopyObject.js'
import { hasDraftsEnabled, hasLocalizeStatusEnabled } from '../../utilities/getVersionsConfig.js'

/**
 * The published state of a document or global before an update, for `afterChange` hooks.
 * `previousDoc` is the latest version, which is a pending draft when one exists, so a hook can't
 * tell from it what visitors saw. Read only when a hook will receive it and the latest version is
 * a draft; otherwise the published state is `previousDoc` itself, or there is none.
 */
export const getPreviousPublishedDoc = async ({
  id,
  collectionConfig,
  fallbackLocale,
  globalConfig,
  locale,
  previousDoc,
  req,
}: {
  collectionConfig?: SanitizedCollectionConfig
  /** The same as for `previousDoc`. */
  fallbackLocale: AfterReadArgs<JsonObject>['fallbackLocale']
  globalConfig?: SanitizedGlobalConfig
  id?: number | string
  /** The same as for `previousDoc`. */
  locale: string
  /** `undefined` for a global that was never saved. */
  previousDoc: JsonObject | undefined
  req: PayloadRequest
}): Promise<JsonObject | undefined> => {
  const entityConfig = collectionConfig ?? globalConfig

  if (!entityConfig || !entityConfig.hooks?.afterChange?.length || !previousDoc) {
    return undefined
  }

  if (!hasDraftsEnabled(entityConfig)) {
    return previousDoc
  }

  // The latest version stands for the published state only when no locale it returns has a draft.
  // With a fallback locale and a status per locale, a published locale can show another locale's
  // draft text, and its own status says nothing about that, so the stored document is read.
  const fallbackCanShowDraft =
    hasLocalizeStatusEnabled(entityConfig) &&
    req.locale !== 'all' &&
    fallbackLocale !== null &&
    fallbackLocale !== false &&
    fallbackLocale !== 'none'

  if (
    !fallbackCanShowDraft &&
    isPublished({ every: true, locale: req.locale ?? undefined, status: previousDoc._status })
  ) {
    return previousDoc
  }

  const stored = collectionConfig
    ? await req.payload.db.findOne<{ id: number | string } & JsonObject>({
        collection: collectionConfig.slug,
        req,
        where: { id: { equals: id } },
      })
    : await req.payload.db.findGlobal<JsonObject>({ slug: entityConfig.slug, req })

  if (
    !stored ||
    !isPublished({ every: false, locale: req.locale ?? undefined, status: stored._status })
  ) {
    return undefined
  }

  return afterRead({
    collection: collectionConfig ?? null,
    context: req.context,
    depth: 0,
    doc: deepCopyObjectSimple(stored),
    draft: false,
    fallbackLocale,
    global: globalConfig ?? null,
    locale,
    overrideAccess: true,
    req,
    showHiddenFields: true,
  })
}

/**
 * `_status` is a string, or an object keyed by locale when the status is localized. With
 * `locale: 'all'`, `every` decides whether all locales must be published or one is enough.
 */
const isPublished = ({
  every,
  locale,
  status,
}: {
  every: boolean
  locale?: string
  status: unknown
}): boolean => {
  if (typeof status !== 'object' || status === null) {
    return status === 'published'
  }

  if (locale === 'all') {
    const statuses = Object.values(status)

    return every ? statuses.every((value) => value === 'published') : statuses.includes('published')
  }

  return Boolean(locale && Reflect.get(status, locale) === 'published')
}
