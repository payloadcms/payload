import type { SanitizedCollectionConfig } from '../../collections/config/types.js'
import type { SanitizedGlobalConfig } from '../../globals/config/types.js'
import type { JsonObject, PayloadRequest } from '../../types/index.js'

import { APIError } from '../../errors/index.js'
import { hasDraftsEnabled } from '../../utilities/getVersionsConfig.js'

/**
 * An update without `draft` and without `_status` starts from the latest version. When that
 * version is a pending draft of a published document, the update would put the draft's content
 * into the published document and drop its published status. The caller has to say which one it
 * means: `draft: true` changes the draft, `_status: 'published'` (or `publishAllLocales: true`)
 * publishes the draft with the change.
 *
 * `publicationRequested` is read from what the caller sent, before `publishAllLocales` fills in
 * `_status`: a status set by default is not a decision to publish.
 */
export const assertPublicationIntent = async ({
  id,
  collectionConfig,
  draft,
  globalConfig,
  latestStatus,
  publicationRequested,
  req,
}: {
  collectionConfig?: SanitizedCollectionConfig
  draft?: boolean
  globalConfig?: SanitizedGlobalConfig
  id?: number | string
  latestStatus: unknown
  publicationRequested: boolean
  req: PayloadRequest
}): Promise<void> => {
  const entityConfig = collectionConfig ?? globalConfig

  if (!entityConfig || !hasDraftsEnabled(entityConfig) || draft || publicationRequested) {
    return
  }

  const draftLocales = localesWithStatus({
    locale: req.locale,
    status: latestStatus,
    wanted: 'draft',
  })

  if (draftLocales.length === 0) {
    return
  }

  const published = collectionConfig
    ? await req.payload.db.findOne<{ id: number | string } & JsonObject>({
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

  const publishedLocales = localesWithStatus({
    locale: req.locale,
    status: published?._status,
    wanted: 'published',
  })

  if (!draftLocales.some((locale) => publishedLocales.includes(locale))) {
    return
  }

  throw new APIError(
    `This ${collectionConfig ? 'document' : 'global'} has a draft that is not published yet. Pass \`draft: true\` to change the draft, or set \`_status: 'published'\` to publish it.`,
    400,
  )
}

/**
 * The locales the update touches whose `_status` is `wanted`. `_status` is a string, or an object
 * keyed by locale when the status is localized; an update with `locale: 'all'` touches every locale.
 * A string status is returned under the empty key, so it matches itself.
 */
const localesWithStatus = ({
  locale,
  status,
  wanted,
}: {
  locale?: null | string
  status: unknown
  wanted: string
}): string[] => {
  if (typeof status !== 'object' || status === null) {
    return status === wanted ? [''] : []
  }

  const entries = Object.entries(status)
  const touched = !locale || locale === 'all' ? entries : entries.filter(([key]) => key === locale)

  return touched.filter(([, value]) => value === wanted).map(([key]) => key)
}
