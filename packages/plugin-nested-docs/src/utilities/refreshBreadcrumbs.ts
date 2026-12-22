import type {
  CollectionAfterChangeHook,
  CollectionBeforeChangeHook,
  Field,
  FieldAffectingData,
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
  deepMergeWithSourceArrays,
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

  // The generator already ran against the stored slug and title. A partial
  // result must not hide the path or earlier computed fields from later hooks.
  for (const hook of [...collection.hooks.beforeValidate, ...collection.hooks.beforeChange]) {
    if (hook !== generateBreadcrumbs) {
      const result = await hook({ ...args, data: proposed, originalDoc: child })
      if (result && result !== proposed) {
        proposed = deepMergeWithSourceArrays(proposed, result)
      }
    }
  }

  // Keep the full paths so a hook on seo.fullTitle cannot select all of seo.
  const paths = new Set([breadcrumbSlug])

  traverseFields({
    callback: ({ field, parentIsLocalized, parentPath }) => {
      if (
        fieldAffectsData(field) &&
        'hooks' in field &&
        (field.localized || parentIsLocalized) &&
        (field.hooks?.beforeValidate?.length ||
          field.hooks?.beforeChange?.length ||
          field.hooks?.afterChange?.length)
      ) {
        paths.add(parentPath + field.name)
      }
    },
    config: req.payload.config,
    fields: collection.fields,
  })

  const fields = flattenTopLevelFields(
    selectRefreshFields({ fields: collection.fields, paths }),
  ).filter(fieldAffectsData)

  const data = copyRefreshValues({ fields, source: proposed, target: deepCopyObjectSimple(child) })
  data[breadcrumbSlug] ??= breadcrumbs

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
  const doc = copyRefreshValues({ fields, source: data, target: child })

  for (const merge of mergeLocaleActions) {
    await merge()
  }

  // SQL adapters replace the locale rows. Preserve the other stored columns,
  // never copying unrelated fields from the access-filtered search result.
  const merged = copyRefreshValues({ fields, source: data, target: stored })
  const changes: JsonObject = {}

  for (const { name } of fields) {
    if (name && !isDeepStrictEqual(doc[name], child[name])) {
      changes[name] = merged[name]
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

// Shared groups and named tabs provide structure. Their other fields must not
// run change hooks once per refreshed locale.
function selectRefreshFields({
  fields,
  paths,
  prefix = '',
}: {
  fields: Field[]
  paths: Set<string>
  prefix?: string
}): Field[] {
  const selected: Field[] = []

  for (const field of flattenTopLevelFields(fields)) {
    if (!fieldAffectsData(field) || !field.name) {
      continue
    }

    const path = prefix + field.name
    if (paths.has(path)) {
      selected.push(field.type === 'tab' ? { type: 'tabs', tabs: [field] } : field)
    } else if (field.type === 'group' || field.type === 'tab') {
      const nested = selectRefreshFields({ fields: field.fields, paths, prefix: path + '.' })
      if (nested.length) {
        const container = { ...field, fields: nested, hooks: undefined }
        selected.push(container.type === 'tab' ? { type: 'tabs', tabs: [container] } : container)
      }
    } else if (
      (field.type === 'array' || field.type === 'blocks') &&
      [...paths].some((key) => key.startsWith(path + '.'))
    ) {
      selected.push(field)
    }
  }

  return selected
}

// The same selection applies to hook input, the notification and the stored
// locale maps. Never replace a shared group with a single translation.
function copyRefreshValues({
  fields,
  source,
  target,
}: {
  fields: FieldAffectingData[]
  source: JsonObject
  target: JsonObject
}): JsonObject {
  const result = { ...target }

  for (const field of fields) {
    if (!field.name) {
      continue
    }

    const { name } = field
    if ((field.type === 'group' || field.type === 'tab') && !field.localized) {
      result[name] = copyRefreshValues({
        fields: flattenTopLevelFields(field.fields).filter(fieldAffectsData),
        source: source[name] ?? {},
        target: target[name] ?? {},
      })
    } else {
      result[name] = deepCopyObjectSimple(source[name])
    }
  }

  return result
}
