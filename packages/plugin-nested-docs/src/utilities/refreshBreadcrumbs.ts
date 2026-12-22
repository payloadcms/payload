import type {
  CollectionAfterChangeHook,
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
  deepCopyObjectSimple,
  traverseFields,
  ValidationError,
} from 'payload'
import { fieldAffectsData, flattenTopLevelFields, hasDraftValidationEnabled } from 'payload/shared'

import type { NestedDocsPluginConfig } from '../types.js'

import { populateBreadcrumbsBeforeChange } from '../hooks/populateBreadcrumbsBeforeChange.js'

type Args = {
  afterChange: CollectionAfterChangeHook[]
  child: JsonObject
  collection: SanitizedCollectionConfig
  isVersion: boolean
  pluginConfig: NestedDocsPluginConfig
  req: PayloadRequest
}

// A shared move changes derived fields, not the child's publication state. A
// normal update would release the editor's lock and add a revision per locale.
export const refreshBreadcrumbs = async ({
  afterChange,
  child: selected,
  collection,
  isVersion,
  pluginConfig,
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

  // Discovery enforces read access. Only reload the selected copy for internal
  // hooks when field access may have removed its title or slug.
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

  const args = {
    collection,
    context: req.context,
    draft: child._status === 'draft',
    global: null,
    operation: 'update',
    overrideAccess: true,
    req,
  } as const

  // Run the same breadcrumb generator and dependent localized field hooks
  // (e.g. a computed title) against this copy's own parent and translation.
  let data = deepCopyObjectSimple(child)

  if (collection.hooks.beforeValidate.length) {
    // As on a regular child resave, validation sees the proposed path.
    data = await populateBreadcrumbsBeforeChange(pluginConfig)({
      ...args,
      data,
      originalDoc: child,
    })

    for (const hook of collection.hooks.beforeValidate) {
      data = (await hook({ ...args, data, originalDoc: child })) || data
    }
  }

  for (const hook of collection.hooks.beforeChange) {
    data = (await hook({ ...args, data, originalDoc: child })) || data
  }

  const breadcrumbSlug = pluginConfig.breadcrumbsFieldSlug || 'breadcrumbs'

  if (isDeepStrictEqual(data[breadcrumbSlug], child[breadcrumbSlug])) {
    return
  }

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
  const traversal = {
    ...args,
    data,
    fields,
    parentIndexPath: '',
    parentIsLocalized: false,
    parentPath: '',
    parentSchemaPath: '',
    siblingData: data,
  }
  const errors: ValidationFieldError[] = []
  const mergeLocaleActions: (() => Promise<void> | void)[] = []

  await beforeChangeTraverseFields({
    ...traversal,
    id,
    doc: child,
    docWithLocales: stored,
    errors,
    fieldLabelPath: '',
    mergeLocaleActions,
    siblingDoc: child,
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
