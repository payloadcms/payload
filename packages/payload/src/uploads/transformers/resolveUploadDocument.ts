import type { Collection, TypeWithID } from '../../collections/config/types.js'
import type { PayloadRequest, Where } from '../../types/index.js'

import { Forbidden } from '../../errors/Forbidden.js'
import { isolateObjectProperty } from '../../utilities/isolateObjectProperty.js'
import { appendVersionToQueryKey } from '../../versions/drafts/appendVersionToQueryKey.js'
import { getUploadFileObjects } from '../fileVersioning/storedFiles.js'
import { isRequestTimeFile } from '../isRequestTimeFile.js'
import { getExactFileDocument } from '../localizedFile.js'

export type ResolvedUploadDocument = {
  /** `false` when no default file is stored, so a request applies the saved `_transforms`. */
  _stored?: boolean | null
  _transforms?: null | Record<string, unknown>
  filename: string
  mimeType: string
  original?: { filename?: null | string; mimeType?: null | string } | null
  variants?: Record<
    string,
    { _stored?: boolean | null; filename?: null | string; mimeType?: null | string } | null
  >
} & TypeWithID

/**
 * The primary filename, original filename, or a configured legacy image size's filename match.
 * Shared with `checkFileAccess.ts` so the two lookups can't drift apart.
 */
export function buildFilenameWhere({
  filename,
  variants,
}: {
  filename: string
  variants?: { name: string }[]
}): Where {
  const filenameCondition: Where = {
    or: [{ filename: { equals: filename } }, { 'original.filename': { equals: filename } }],
  }

  variants?.forEach(({ name }) => {
    filenameCondition.or!.push({
      [`variants.${name}.filename`]: { equals: filename },
    })
  })

  return filenameCondition
}

/**
 * The file a request actually targets: the primary file, the original, or the image size whose
 * filename matched (a size can be stored in a different format than the primary file via
 * `formatOptions`). A file that is not stored is built from the original when it is requested, so
 * a size with no known MIME type uses the original's.
 */
export function getRequestedFile({
  document,
  filename,
}: {
  document: ResolvedUploadDocument
  filename: string
}): { filename: string; isBuiltAtRequest: boolean; mimeType: string; variantName?: string } {
  if (document.filename !== filename) {
    if (document.original?.filename === filename && document.original.mimeType) {
      return { filename, isBuiltAtRequest: false, mimeType: document.original.mimeType }
    }

    const variant = Object.entries(document.variants ?? {}).find(
      ([, size]) => size?.filename === filename,
    )

    if (variant) {
      const [variantName, size] = variant

      return {
        filename,
        isBuiltAtRequest: isRequestTimeFile({ entry: size }),
        mimeType: size?.mimeType ?? document.original?.mimeType ?? document.mimeType,
        variantName,
      }
    }
  }

  return {
    filename: document.filename,
    isBuiltAtRequest: isRequestTimeFile({ entry: document }),
    mimeType: document.mimeType,
  }
}

/**
 * Finds a current upload or latest draft by filename and optional storage prefix.
 * Always looks up the document when called: transformer planning needs its
 * authoritative mimeType even when read access returns true. The transformer lookup
 * is unfiltered; callers enforcing access can supply their read constraints.
 * Older versions are resolved separately through an explicit version ID.
 */
export async function resolveUploadDocument({
  collection,
  filename,
  prefix,
  req,
  where,
}: {
  collection: Collection
  filename: string
  prefix?: string
  req: PayloadRequest
  where?: Where
}): Promise<ResolvedUploadDocument | undefined> {
  if (filename.includes('../') || filename.includes('..\\')) {
    throw new Forbidden(req.t)
  }

  const { config } = collection

  const constraints: Where[] = [buildFilenameWhere({ filename, variants: config.upload.variants })]

  if (typeof prefix === 'string') {
    constraints.push({ prefix: { equals: prefix } })
  }

  if (where) {
    constraints.push(where)
  }

  const query = constraints.length > 1 ? { and: constraints } : constraints[0]

  const locale = config.upload.localized ? req.locale : undefined
  let doc = await req.payload.db.findOne({
    ...(locale && { locale }),
    collection: config.slug,
    req,
    where: query,
  })

  if (!doc && config.versions && config.versions.drafts) {
    const { docs } = await req.payload.db.queryDrafts({
      collection: config.slug,
      ...(locale && { locale }),
      limit: 1,
      pagination: true,
      req,
      where: appendVersionToQueryKey(query),
    })

    doc = docs[0] ?? null
  }

  if (!doc) {
    return
  }
  return (
    locale ? getExactFileDocument({ collection: config, doc, locale }) : doc
  ) as ResolvedUploadDocument
}

/** The file URL identifies the owner, irrespective of the locale sent by the browser. */
export function requestForFileLocale({
  locale,
  req,
}: {
  locale: string
  req: PayloadRequest
}): PayloadRequest {
  const scoped = isolateObjectProperty(req, [
    'locale',
    'fallbackLocale',
    'fileTransform',
    'query',
    'searchParams',
  ])
  scoped.locale = locale
  scoped.fallbackLocale = false
  scoped.query = { ...req.query, 'fallback-locale': 'none', locale }
  if (req.searchParams?.has('locale')) {
    const searchParams = new URLSearchParams(req.searchParams)
    searchParams.set('locale', locale)
    Object.assign(scoped, { searchParams })
  }
  return scoped
}

export async function findLocalizedFileOwner(args: {
  collection: Collection
  filename: string
  prefix?: string
  req: PayloadRequest
}): Promise<{ document: ResolvedUploadDocument; req: PayloadRequest } | undefined> {
  const { localization } = args.req.payload.config
  if (localization) {
    for (const locale of localization.localeCodes) {
      const req = requestForFileLocale({ locale, req: args.req })
      const document = await resolveUploadDocument({ ...args, req })
      if (
        document &&
        getUploadFileObjects({ doc: document }).some(
          ({ value }) => value.filename === args.filename,
        )
      ) {
        return { document, req }
      }
    }
  }
}
