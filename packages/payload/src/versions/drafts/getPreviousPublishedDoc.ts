import type { SanitizedCollectionConfig } from '../../collections/config/types.js'
import type { AfterReadArgs } from '../../fields/hooks/afterRead/index.js'
import type { SanitizedGlobalConfig } from '../../globals/config/types.js'
import type { JsonObject, PayloadRequest } from '../../types/index.js'

import { afterRead } from '../../fields/hooks/afterRead/index.js'
import { deepCopyObjectSimple } from '../../utilities/deepCopyObject.js'
import { hasDraftsEnabled } from '../../utilities/getVersionsConfig.js'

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
  previousDoc: JsonObject
  req: PayloadRequest
}): Promise<JsonObject | undefined> => {
  const entityConfig = collectionConfig ?? globalConfig

  if (!entityConfig || !entityConfig.hooks?.afterChange?.length) {
    return undefined
  }

  if (!hasDraftsEnabled(entityConfig)) {
    return previousDoc
  }

  if (isPublished({ locale: req.locale ?? undefined, status: previousDoc._status })) {
    return previousDoc
  }

  const stored = collectionConfig
    ? await req.payload.db.findOne<{ id: number | string } & JsonObject>({
        collection: collectionConfig.slug,
        req,
        where: { id: { equals: id } },
      })
    : await req.payload.db.findGlobal<JsonObject>({ slug: entityConfig.slug, req })

  if (!stored || !isPublished({ locale: req.locale ?? undefined, status: stored._status })) {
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
 * `_status` is a string, or an object keyed by locale when the status is localized.
 */
const isPublished = ({ locale, status }: { locale?: string; status: unknown }): boolean => {
  if (typeof status === 'object' && status !== null && locale && locale in status) {
    return Reflect.get(status, locale) === 'published'
  }

  return status === 'published'
}
