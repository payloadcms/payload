import type {
  CollectionAfterChangeHook,
  CollectionBeforeChangeHook,
  JsonObject,
  PayloadRequest,
  SanitizedCollectionConfig,
  TypeWithID,
  ValidationFieldError,
} from 'payload'

import { isDeepStrictEqual } from 'node:util'
import {
  afterChangeTraverseFields,
  APIError,
  beforeChangeTraverseFields,
  beforeValidateTraverseFields,
  deepCopyObjectSimple,
  traverseFields,
  ValidationError,
} from 'payload'
import { fieldAffectsData, flattenTopLevelFields, hasDraftValidationEnabled } from 'payload/shared'

type Args = {
  afterChange: CollectionAfterChangeHook[]
  breadcrumbSlug: string
  child: JsonObject
  collection: SanitizedCollectionConfig
  generateBreadcrumbs: CollectionBeforeChangeHook
  isVersion: boolean
  req: PayloadRequest
}

// A shared move changes derived fields, not the child's publication state. A
// normal update would release the editor's lock and add a revision per locale.
export const refreshBreadcrumbs = async ({
  afterChange,
  breadcrumbSlug,
  child: selected,
  collection,
  generateBreadcrumbs,
  isVersion,
  req,
}: Args) => {
  const { id } = selected
  const { db } = req.payload
  const query = { collection: collection.slug, locale: 'all', req }
  const isMongo = db.name === 'mongoose'
  const latest = { latest: { equals: true }, parent: { equals: id } }
  const version = isVersion
    ? (await db.findVersions({ ...query, limit: 1, where: latest })).docs[0]
    : undefined
  const stored = isVersion
    ? version?.version
    : await db.findOne<JsonObject & TypeWithID>({ ...query, where: { id: { equals: id } } })

  const conflict = () => new APIError(req.t('general:documentModified'), 409)

  if (!stored || (collection.timestamps && stored.updatedAt !== selected.updatedAt)) {
    throw conflict()
  }

  // Discovery enforces document access. Reload only that copy when field
  // access may have hidden its breadcrumbs, title or slug.
  const child: JsonObject = req.context.nestedDocsEnforceReadAccess
    ? await req.payload.findByID({
        id,
        collection: collection.slug,
        depth: 0,
        draft: isVersion,
        fallbackLocale: false,
        overrideAccess: true,
        req,
      })
    : selected

  if (collection.timestamps && child.updatedAt !== selected.updatedAt) {
    throw conflict()
  }

  if (!child[breadcrumbSlug]?.length) {
    return
  }

  const args = {
    collection,
    context: req.context,
    draft: child._status === 'draft',
    global: null,
    operation: 'update',
    overrideAccess: true,
    req,
  } as const

  // Validate the proposed path before running dependent field hooks.
  let proposed: JsonObject = await generateBreadcrumbs({
    ...args,
    data: deepCopyObjectSimple(child),
    originalDoc: child,
  })

  const breadcrumbs = proposed[breadcrumbSlug]

  if (isDeepStrictEqual(breadcrumbs, child[breadcrumbSlug])) {
    return
  }

  const traversal = {
    ...args,
    id,
    doc: child,
    parentIndexPath: '',
    parentIsLocalized: false,
    parentPath: '',
    parentSchemaPath: '',
    siblingDoc: child,
  }

  await beforeValidateTraverseFields({
    ...traversal,
    data: proposed,
    fields: collection.fields,
    siblingData: proposed,
  })

  // The generator already ran against the stored slug and title.
  for (const hook of [...collection.hooks.beforeValidate, ...collection.hooks.beforeChange]) {
    if (hook !== generateBreadcrumbs) {
      proposed = (await hook({ ...args, data: proposed, originalDoc: child })) || proposed
    }
  }

  // Keep the generated path if a hook returned a partial update. Leave unrelated
  // changes behind, including siblings of a computed field like seo.fullTitle.
  const data = deepCopyObjectSimple(child)

  data[breadcrumbSlug] = proposed[breadcrumbSlug] ?? breadcrumbs

  // Keep the container of each localized hook so Payload can traverse nested fields.
  const names = new Set([breadcrumbSlug])
  traverseFields({
    callback: ({ field, parentIsLocalized, parentPath }) => {
      if (
        fieldAffectsData(field) &&
        'hooks' in field &&
        (field.localized || parentIsLocalized) &&
        (field.hooks?.beforeChange?.length || field.hooks?.afterChange?.length)
      ) {
        names.add(parentPath.split('.')[0] || field.name)
      }
    },
    config: req.payload.config,
    fields: collection.fields,
  })
  const fields = flattenTopLevelFields(collection.fields)
    .filter(fieldAffectsData)
    .filter((field) => field.name && names.has(field.name))

  const errors: ValidationFieldError[] = []
  const mergeLocaleActions: (() => Promise<void> | void)[] = []

  await beforeChangeTraverseFields({
    ...traversal,
    data,
    docWithLocales: stored,
    errors,
    fieldLabelPath: '',
    fields,
    mergeLocaleActions,
    siblingData: data,
    siblingDocWithLocales: stored,
    skipValidation: args.draft && !hasDraftValidationEnabled(collection),
  })

  if (errors.length) {
    throw new ValidationError({ collection: collection.slug, errors, req })
  }

  // Snapshot only the fields we write before the locale merges mutate them.
  const doc = deepCopyObjectSimple(child)

  for (const { name } of fields) {
    if (name) {
      doc[name] = deepCopyObjectSimple(data[name])
    }
  }

  for (const merge of mergeLocaleActions) {
    await merge()
  }

  // SQL adapters replace the locale rows. Preserve the other stored columns,
  // never copying unrelated fields from the access-filtered search result.
  const changes: JsonObject = {}

  for (const { name } of fields) {
    if (name && !isDeepStrictEqual(doc[name], child[name])) {
      changes[name] = data[name]
    }
  }

  if (version) {
    const where = {
      ...latest,
      id: { equals: version.id },
      updatedAt: { equals: version.updatedAt },
    }

    // SQL updateVersion needs an ID for nested arrays. Recheck the latest
    // revision inside the transaction after running the hooks.
    // FIXME: Without a transaction, SQL cannot guard this write atomically.
    if (!isMongo && !(await db.findVersions({ ...query, limit: 1, where })).docs.length) {
      throw conflict()
    }

    const updated = await db.updateVersion({
      ...query,
      ...(isMongo ? { where } : { id: version.id }),
      versionData: { updatedAt: version.updatedAt, version: { ...stored, ...changes } },
    })

    if (!updated) {
      throw conflict()
    }
  } else {
    const updated = await db.updateOne({
      ...query,
      data: isMongo ? { ...changes, updatedAt: null } : { ...stored, ...changes },
      where: {
        id: { equals: id },
        ...(collection.timestamps ? { updatedAt: { equals: stored.updatedAt } } : {}),
      },
    })

    if (!updated) {
      throw conflict()
    }
  }

  await afterChangeTraverseFields({
    ...traversal,
    data: doc,
    doc,
    fields,
    previousDoc: child,
    previousSiblingDoc: child,
    siblingData: doc,
    siblingDoc: doc,
  })

  // The latest published revision mirrors the live document.
  if (!isVersion || args.draft) {
    let result = doc
    for (const hook of afterChange) {
      result = (await hook({ ...args, data: doc, doc: result, previousDoc: child })) || result
    }
  }
}
