import { isDeepStrictEqual } from 'node:util'

import type { SanitizedCollectionConfig } from '../../../collections/config/types.js'
import type { JsonObject, PayloadRequest, Where } from '../../../types/index.js'

import { validateQueryPaths } from '../../../database/queryValidation/validateQueryPaths.js'
import { QueryError } from '../../../errors/QueryError.js'
import { getFieldByPath } from '../../../utilities/getFieldByPath.js'
import { getObjectDotNotation } from '../../../utilities/getObjectDotNotation.js'
import { isolateObjectProperty } from '../../../utilities/isolateObjectProperty.js'

type ScopeArgs = {
  collection: SanitizedCollectionConfig
  data?: JsonObject
  /**
   * The document as it is stored, with localized values keyed by locale. Supplies the scope's values
   * that `data` leaves out.
   */
  docWithLocales?: JsonObject
  /** Name of the slug field. */
  field: string
  /** The locale that the slug is checked in. */
  locale?: string
  /** The slug field's `unique` option. */
  unique?: boolean
}

type Args = {
  /** Set when `data` comes from the form, which leaves out fields that the user can't see. */
  isFormData?: boolean
  overrideAccess?: boolean
  req: PayloadRequest
} & ScopeArgs

/** For each unique compound index with the slug, the values of its other fields. */
const getScopes = ({
  collection,
  data = {},
  docWithLocales = {},
  field,
  locale,
  unique,
}: ScopeArgs): { path: string; value: unknown }[][] => {
  if (unique !== false) {
    return []
  }

  return collection.sanitizedIndexes
    .filter((index) => index.unique && index.fields.some(({ path }) => path === field))
    .map(({ fields }) =>
      fields
        .filter(({ path }) => path !== field)
        .map(({ localizedPath, path, pathHasLocalized }) => ({
          path,
          value: getObjectDotNotation(
            data,
            path,
            getObjectDotNotation(
              docWithLocales,
              locale && pathHasLocalized ? localizedPath.replaceAll('<locale>', locale) : path,
            ),
          ),
        })),
    )
}

const buildWhere = (scopes: ReturnType<typeof getScopes>): Where => ({
  or: scopes.map((fields) => ({
    and: fields.map(({ path, value }) => ({ [path]: { equals: value ?? null } })),
  })),
})

/** Field hooks run concurrently, so the slug's hook can't see what another field's hook returns. */
const hasBeforeChangeHook = (collection: SanitizedCollectionConfig, path: string): boolean =>
  path.split('.').some((_, index, segments) => {
    const field = getFieldByPath({
      fields: collection.flattenedFields,
      path: segments.slice(0, index + 1).join('.'),
    })?.field

    return Boolean(field && 'hooks' in field && field.hooks?.beforeChange?.length)
  })

/**
 * A slug field with `unique: false` can still be unique within a scope, e.g. per tenant, through a
 * unique compound index. Returns the constraint that limits a uniqueness check to the scope of the
 * document being written, or `undefined` when the slug has to be unique in the whole collection.
 *
 * The whole collection is also the safe choice when the scope is uncertain, because the slug is then
 * unique in every scope. That is when a field of the index:
 *   - has a `beforeChange` hook, which can still change its value
 *   - can't be read by the user, who could otherwise find out its value from the outcome
 *   - is missing from the form
 * or when the user can't read the slug.
 */
export const getSlugScope = async ({
  isFormData,
  overrideAccess = false,
  req,
  ...args
}: Args): Promise<undefined | Where> => {
  const { collection, field, locale } = args
  const scopes = getScopes(args)

  if (
    !scopes.length ||
    scopes
      .flat()
      .some(
        ({ path, value }) =>
          (isFormData && value === undefined) || hasBeforeChangeHook(collection, path),
      )
  ) {
    return undefined
  }

  const where = buildWhere(scopes)

  if (!overrideAccess) {
    // Like the uniqueness query itself, use the slug's locale and stay out of the transaction.
    const queryReq = isolateObjectProperty(req, ['locale', 'transactionID'])
    queryReq.locale = locale ?? req.locale
    delete queryReq.transactionID

    try {
      await validateQueryPaths({
        collectionConfig: collection,
        overrideAccess,
        req: queryReq,
        // The slug too: its scope tells more about a taken slug than the whole collection does.
        where: { and: [{ [field]: { exists: true } }, where] },
      })
    } catch (error) {
      if (error instanceof QueryError) {
        return undefined
      }
      throw error
    }
  }

  return where
}

/**
 * Whether the document moves to another scope, e.g. another tenant, where its slug can be taken. An
 * index with `requireExists` decides that itself, since it may not cover the document.
 */
export const slugScopeHasChanged = ({ data, ...args }: ScopeArgs): boolean =>
  !args.collection.sanitizedIndexes.some(
    ({ fields, requireExists }) =>
      requireExists?.length && fields.some(({ path }) => path === args.field),
  ) && !isDeepStrictEqual(buildWhere(getScopes({ ...args, data })), buildWhere(getScopes(args)))
