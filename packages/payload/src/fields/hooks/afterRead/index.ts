import type { SanitizedCollectionConfig } from '../../../collections/config/types.js'
import type { SanitizedGlobalConfig } from '../../../globals/config/types.js'
import type { RequestContext, TypedFallbackLocale } from '../../../index.js'
import type { JsonObject, PayloadRequest, PopulateType, SelectType } from '../../../types/index.js'
import type { Field } from '../../config/types.js'

import {
  getExactFileDocument,
  getFileFieldNames,
  getFileLocales,
} from '../../../uploads/localizedFile.js'
import { flattenDataByLocale } from '../../../utilities/flattenDataByLocale.js'
import { getSelectMode } from '../../../utilities/getSelectMode.js'
import { isolateObjectProperty } from '../../../utilities/isolateObjectProperty.js'
import { traverseFields } from './traverseFields.js'

export type AfterReadArgs<T extends JsonObject> = {
  collection: null | SanitizedCollectionConfig
  context: RequestContext
  currentDepth?: number
  depth: number
  doc: T
  draft: boolean
  fallbackLocale: TypedFallbackLocale
  findMany?: boolean
  /**
   * Controls whether locales should be flattened into the requested locale.
   * E.g.: { [locale]: fields } -> fields
   *
   * @default true
   */
  flattenLocales?: boolean
  global: null | SanitizedGlobalConfig
  locale: string
  overrideAccess: boolean
  populate?: PopulateType
  req: PayloadRequest
  select?: SelectType
  showHiddenFields: boolean
}

/**
 * This function is responsible for the following actions, in order:
 * - Remove hidden fields from response
 * - Flatten locales into requested locale. If the input doc contains all locales, the output doc after this function will only contain the requested locale.
 * - Sanitize outgoing data (point field, etc.)
 * - Execute field hooks
 * - Execute read access control
 * - Populate relationships
 */

export async function afterRead<T extends JsonObject>(args: AfterReadArgs<T>): Promise<T> {
  const { collection, doc, fallbackLocale, locale } = args
  if (!collection?.upload?.localized || args.flattenLocales === false) {
    return readFields(args)
  }
  const available = getFileLocales({ collection, doc })
  if (locale !== 'all') {
    const fallbacks = Array.isArray(fallbackLocale)
      ? fallbackLocale
      : fallbackLocale
        ? [fallbackLocale]
        : []
    const fileLocale = [locale, ...fallbacks].find((code) => available.includes(code)) ?? locale
    Object.assign(doc, getExactFileDocument({ collection, doc, locale: fileLocale }))
    return readFields(args, undefined, fileLocale)
  }
  // A URL hook needs scalar siblings even when the API response contains locale maps.
  const names = getFileFieldNames(collection)
  const fileFields = collection.fields.filter((field) => 'name' in field && names.has(field.name))
  const ordinaryFields = collection.fields.filter((field) => !fileFields.includes(field))
  const results = await Promise.all(
    available.map(async (code) => {
      const req = isolateObjectProperty(args.req, 'locale')
      req.locale = code
      const file = getExactFileDocument({ collection, doc, locale: code })
      return [
        code,
        await readFields({ ...args, doc: file, locale: code, req }, fileFields, code),
      ] as const
    }),
  )
  for (const name of names) {
    const values = results.flatMap(([code, file]) =>
      Object.hasOwn(file, name) ? [[code, file[name]]] : [],
    )
    if (values.length) {
      Object.assign(doc, { [name]: Object.fromEntries(values) })
    } else {
      delete doc[name]
    }
  }
  return readFields(args, ordinaryFields)
}

async function readFields<T extends JsonObject>(
  args: AfterReadArgs<T>,
  fields?: Field[],
  fileLocale?: string,
): Promise<T> {
  const {
    collection,
    context,
    currentDepth: incomingCurrentDepth,
    depth: incomingDepth,
    doc: incomingDoc,
    draft,
    fallbackLocale,
    findMany,
    flattenLocales = true,
    global,
    locale,
    overrideAccess,
    populate,
    req,
    select,
    showHiddenFields,
  } = args

  const fieldPromises: Promise<void>[] = []
  const populationPromises: Promise<void>[] = []

  let depth =
    incomingDepth || incomingDepth === 0
      ? parseInt(String(incomingDepth), 10)
      : req.payload.config.defaultDepth
  if (depth > req.payload.config.maxDepth) {
    depth = req.payload.config.maxDepth
  }

  const currentDepth = incomingCurrentDepth || 1

  let fileView
  if (fileLocale && collection) {
    const fileReq = isolateObjectProperty(req, 'locale')
    fileReq.locale = fileLocale
    const names = getFileFieldNames(collection)
    // Projection and access checks mutate the response. File hooks still need the full source.
    const source = flattenDataByLocale({
      configBlockReferences: req.payload.config.blocks,
      docWithLocales: incomingDoc,
      fallbackLocale,
      fields: collection.fields.filter((field) => !('name' in field && names.has(field.name))),
      locale: fileLocale,
    })
    fileView = { names, req: fileReq, source }
  }

  traverseFields({
    collection,
    context,
    currentDepth,
    depth,
    doc: incomingDoc,
    draft,
    fallbackLocale,
    fieldDepth: 0,
    fieldPromises,
    fields: fields ?? (collection?.fields || global?.fields)!,
    fileView,
    findMany: findMany!,
    flattenLocales,
    global,
    locale,
    overrideAccess,
    parentIndexPath: '',
    parentIsLocalized: false,
    parentPath: '',
    parentSchemaPath: '',
    populate,
    populationPromises,
    req,
    select,
    selectMode: select ? getSelectMode(select) : undefined,
    showHiddenFields,
    siblingDoc: incomingDoc,
  })

  /**
   * Await all field and population promises in parallel.
   * A field promise is able to add more field promises to the fieldPromises array, which will not be
   * awaited in the first run.
   * This is why we need to loop again to process the new field promises, until there are no more field promises left.
   */
  let iterations = 0
  while (fieldPromises.length > 0 || populationPromises.length > 0) {
    const currentFieldPromises = fieldPromises.splice(0, fieldPromises.length)
    const currentPopulationPromises = populationPromises.splice(0, populationPromises.length)

    await Promise.all(currentFieldPromises)
    await Promise.all(currentPopulationPromises)

    iterations++
    if (iterations >= 100) {
      throw new Error(
        'Infinite afterRead promise loop detected. A hook is likely adding field promises in an infinitely recursive way.',
      )
    }
  }
  return incomingDoc
}
