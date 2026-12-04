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
 * `_status`: a status set by default is not a decision to publish. Moving a document to the trash
 * or out of it is not checked: it does not publish anything, and the trash actions cannot pass
 * `draft` or `_status`.
 *
 * The latest version is read here rather than taken from the caller, since a bulk update works
 * from the published document.
 */
export const assertPublicationIntent = async ({
  id,
  collectionConfig,
  draft,
  globalConfig,
  publicationRequested,
  req,
  trashing,
}: {
  collectionConfig?: SanitizedCollectionConfig
  draft?: boolean
  globalConfig?: SanitizedGlobalConfig
  id?: number | string
  publicationRequested: boolean
  req: PayloadRequest
  /** Whether the update moves the document to the trash or out of it. */
  trashing?: boolean
}): Promise<void> => {
  const entityConfig = collectionConfig ?? globalConfig

  if (
    !entityConfig ||
    !hasDraftsEnabled(entityConfig) ||
    draft ||
    publicationRequested ||
    trashing
  ) {
    return
  }

  const { docs: latestVersions } = collectionConfig
    ? await req.payload.db.findVersions<JsonObject>({
        collection: collectionConfig.slug,
        limit: 1,
        pagination: false,
        req,
        where: { and: [{ parent: { equals: id } }, { latest: { equals: true } }] },
      })
    : await req.payload.db.findGlobalVersions<JsonObject>({
        global: entityConfig.slug,
        limit: 1,
        pagination: false,
        req,
        where: { latest: { equals: true } },
      })

  const draftLocales = localesWithStatus({
    locale: req.locale,
    status: latestVersions[0]?.version?._status,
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
