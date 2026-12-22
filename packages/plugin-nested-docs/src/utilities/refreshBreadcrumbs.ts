import type {
  CollectionAfterChangeHook,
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
  ValidationError,
} from 'payload'
import { fieldAffectsData, flattenTopLevelFields, hasDraftValidationEnabled } from 'payload/shared'

import type { GenerateBreadcrumbs } from '../hooks/populateBreadcrumbsBeforeChange.js'

type Args = {
  afterChange: CollectionAfterChangeHook[]
  breadcrumbSlug: string
  child: JsonObject
  collection: SanitizedCollectionConfig
  generateBreadcrumbs: GenerateBreadcrumbs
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
  const sourceFields = new Set<string>()
  const validated: JsonObject = await generateBreadcrumbs({
    ...args,
    data: deepCopyObjectSimple(child),
    originalDoc: child,
    sourceFields,
  })

  const breadcrumbs = validated[breadcrumbSlug]

  if (isDeepStrictEqual(breadcrumbs, child[breadcrumbSlug])) {
    return
  }

  const fields = flattenTopLevelFields(
    selectRefreshFields({ breadcrumbSlug, fields: collection.fields, sourceFields }),
  ).filter(fieldAffectsData)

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
    data: validated,
    fields,
    siblingData: validated,
  })

  // The generator already ran against the stored slug and title. A partial
  // result must not hide the path or earlier computed fields from later hooks.
  let proposed = deepCopyObjectSimple(validated)

  for (const hook of [...collection.hooks.beforeValidate, ...collection.hooks.beforeChange]) {
    if (hook !== generateBreadcrumbs) {
      const result = await hook({ ...args, data: proposed, originalDoc: child })
      if (result && result !== proposed) {
        proposed = deepMergeWithSourceArrays(proposed, result)
      }
    }
  }

  const data = copyRefreshValues({
    fields,
    fromCollection: true,
    source: proposed,
    target: validated,
  })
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
  const merged = copyRefreshValues({ fields, locale: req.locale, source: data, target: stored })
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
    // FIXME: SQL autosaves can race the write unless the database serializes both operations.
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

  // The latest published revision mirrors the live document.
  if (isVersion && !args.draft) {
    return
  }

  return async () => {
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

    let result = doc
    for (const hook of afterChange) {
      result = (await hook({ ...args, data: doc, doc: result, previousDoc: child })) || result
    }
  }
}

// A hook on one localized leaf must not opt its siblings into a move.
function selectRefreshFields({
  breadcrumbSlug,
  fields,
  parentIsLocalized = false,
  sourceFields,
}: {
  breadcrumbSlug?: string
  fields: Field[]
  parentIsLocalized?: boolean
  sourceFields?: Set<string>
}): Field[] {
  const selected: Field[] = []

  for (const field of flattenTopLevelFields(fields)) {
    if (!fieldAffectsData(field) || !field.name) {
      continue
    }

    if (field.name === breadcrumbSlug) {
      selected.push(field.type === 'tab' ? { type: 'tabs', tabs: [field] } : field)
      continue
    }

    // Other repeatable fields belong to the editor, including their row hooks.
    if (sourceFields?.has(field.name) || field.type === 'array' || field.type === 'blocks') {
      continue
    }

    const localized = parentIsLocalized || field.localized
    const hooks = localized && 'hooks' in field ? field.hooks : undefined
    const refresh =
      hooks?.beforeValidate?.length || hooks?.beforeChange?.length || hooks?.afterChange?.length

    if (field.type === 'group' || field.type === 'tab') {
      const nested = selectRefreshFields({ fields: field.fields, parentIsLocalized: localized })
      if (refresh || nested.length) {
        const container = { ...field, fields: nested, ...(!refresh && { hooks: undefined }) }
        selected.push(container.type === 'tab' ? { type: 'tabs', tabs: [container] } : container)
      }
    } else if (refresh) {
      selected.push(field)
    }
  }

  return selected
}

// The same selection applies to hook input, the notification and the stored
// locale maps. Never replace a shared group with a single translation.
function copyRefreshValues({
  fields,
  fromCollection = false,
  locale,
  source,
  target,
}: {
  fields: FieldAffectingData[]
  fromCollection?: boolean
  locale?: PayloadRequest['locale']
  source: JsonObject
  target: JsonObject
}): JsonObject {
  const result = { ...target }

  for (const field of fields) {
    if (!field.name) {
      continue
    }

    const { name } = field

    // Only a container's own hooks may return a complete localized object.
    const ownsValue = !fromCollection && 'hooks' in field && field.hooks

    if ((field.type === 'group' || field.type === 'tab') && !ownsValue) {
      const key = field.localized && locale
      const value = copyRefreshValues({
        fields: flattenTopLevelFields(field.fields).filter(fieldAffectsData),
        fromCollection,
        locale: key ? undefined : locale,
        source: (key ? source[name]?.[key] : source[name]) ?? {},
        target: (key ? target[name]?.[key] : target[name]) ?? {},
      })
      result[name] = key ? { ...target[name], [key]: value } : value
    } else {
      result[name] = deepCopyObjectSimple(source[name])
    }
  }

  return result
}
