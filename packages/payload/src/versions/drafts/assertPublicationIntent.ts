import type { SanitizedCollectionConfig } from '../../collections/config/types.js'
import type { SanitizedGlobalConfig } from '../../globals/config/types.js'
import type { JsonObject, PayloadRequest } from '../../types/index.js'

import { APIError } from '../../errors/index.js'
import { hasDraftsEnabled } from '../../utilities/getVersionsConfig.js'

/**
 * An update without `draft` and without `_status` starts from the latest version. When that
 * version is a pending draft of a published document, the update would put the draft's content
 * into the published document and drop its published status. The caller has to say which one it
 * means: `draft: true` changes the draft, `_status: 'published'` publishes the draft with the change.
 */
export const assertPublicationIntent = async ({
  id,
  collectionConfig,
  data,
  draft,
  globalConfig,
  latestStatus,
  req,
}: {
  collectionConfig?: SanitizedCollectionConfig
  data: JsonObject
  draft?: boolean
  globalConfig?: SanitizedGlobalConfig
  id?: number | string
  latestStatus: unknown
  req: PayloadRequest
}): Promise<void> => {
  const entityConfig = collectionConfig ?? globalConfig

  if (
    !entityConfig ||
    !hasDraftsEnabled(entityConfig) ||
    draft ||
    data._status !== undefined ||
    statusInLocale({ locale: req.locale, status: latestStatus }) !== 'draft'
  ) {
    return
  }

  const published = collectionConfig
    ? await req.payload.db.findOne<JsonObject>({
        collection: collectionConfig.slug,
        req,
        select: { _status: true },
        where: { id: { equals: id } },
      })
    : await req.payload.db.findGlobal<JsonObject>({
        slug: entityConfig.slug,
        req,
        select: { _status: true },
      })

  if (statusInLocale({ locale: req.locale, status: published?._status }) !== 'published') {
    return
  }

  throw new APIError(
    `This ${collectionConfig ? 'document' : 'global'} has a draft that is not published yet. Pass \`draft: true\` to change the draft, or set \`_status: 'published'\` to publish it.`,
    400,
  )
}

/**
 * `_status` is a string, or an object keyed by locale when the status is localized.
 */
const statusInLocale = ({ locale, status }: { locale?: string; status: unknown }): unknown => {
  if (typeof status === 'object' && status !== null && locale && locale in status) {
    return Reflect.get(status, locale)
  }

  return status
}
