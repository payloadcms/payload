import type { TypeWithID } from '../../../collections/config/types.js'
import type { FieldHook } from '../../config/types.js'
import type { Slugify } from './types.js'

import { ValidationError } from '../../../errors/index.js'
import { fieldValueExists } from '../../../utilities/fieldValueExists.js'
import { getUniqueFieldValue } from '../../../utilities/getUniqueFieldValue.js'
import { hasDraftsEnabled } from '../../../utilities/getVersionsConfig.js'
import { slugify as defaultSlugify } from '../../../utilities/slugify.js'
import { consumeSlugDuplicateFallback } from './duplicateContext.js'
import { getSlugFallbackValue } from './getSlugFallbackValue.js'
import { getSlugScope, slugScopeHasChanged } from './getSlugScope.js'
import { hasValue } from './hasValue.js'

type Args = {
  localized?: boolean
  name: string
  slugify?: Slugify
  unique?: boolean
  useAsSlug?: string
}

/**
 * `beforeChange` hook for the native `slug` field.
 *
 * Fills the slug only while empty and never rewrites one that's set, so a lagging autosave can't
 * clobber it with a stale value:
 *   - empty with no source falls back to `<singular>-<N>`, e.g. `posts-1` (see {@link getSlugFallbackValue})
 *   - explicit input and the source field are slugified, e.g. "Hello World" → "hello-world"
 *   - an already-set slug is preserved as-is
 *
 * Generated values dedupe against existing slugs; a localized slug is unique per-locale, so its
 * dedupe and fallback are scoped to the locale being written. Likewise, a slug that a unique
 * compound index makes unique per scope only dedupes within it (see {@link getSlugScope}). Globals
 * have no collection to dedupe against, so their slug is left as-is.
 */
export const generateSlug =
  ({ name, localized, slugify: customSlugify, unique, useAsSlug }: Args): FieldHook =>
  async ({
    collection,
    context,
    data,
    operation,
    originalDoc,
    overrideAccess = false,
    req,
    siblingDocWithLocales,
    value,
  }) => {
    const slugify = (valueToSlugify: unknown) =>
      customSlugify
        ? customSlugify({ data: (data ?? {}) as TypeWithID, req, valueToSlugify })
        : defaultSlugify(valueToSlugify as string)

    // A localized slug is unique only within its locale, so every uniqueness query below is scoped
    // to the locale being written.
    const locale = localized ? (req.locale ?? undefined) : undefined

    const scopeArgs = {
      data,
      docWithLocales: siblingDocWithLocales,
      field: name,
      locale: req.locale ?? undefined,
      unique,
    }
    const getWhere = () =>
      collection ? getSlugScope({ ...scopeArgs, collection, overrideAccess, req }) : undefined

    // A duplicated document:
    //  - Takes a fresh `<singular>-<N>` fallback — not the original's slug, not a source-derived one
    //  - Skips the explicit-collision check below (see generateSlugBeforeDuplicate).
    if (collection && consumeSlugDuplicateFallback(context, name)) {
      return await getSlugFallbackValue({
        collection,
        field: name,
        locale,
        overrideAccess,
        req,
        slugify,
        where: await getWhere(),
      })
    }

    const storedSlug = originalDoc?.[name]

    const storedSlugHasValue = hasValue(storedSlug)

    // Explicit value from the client wins — normalized through the field's slugify.
    // A value that slugifies to nothing (e.g. "!!!") isn't a usable slug,
    // so fall through to the source/fallback rather than store an empty one.
    let slug = hasValue(value) ? await slugify(value) : undefined

    // On update, preserve a slug that is already set — only fill it while empty.
    if (!hasValue(slug) && operation !== 'create' && storedSlugHasValue) {
      slug = storedSlug
    }

    if (hasValue(slug)) {
      const isUnchanged = slug === storedSlug
      const where =
        isUnchanged && !(collection && slugScopeHasChanged({ ...scopeArgs, collection }))
          ? undefined
          : await getWhere()

      // Unchanged from what's stored — already unique, so skip the collision query, unless the
      // document moves to another scope. Autosave resends the current slug on every tick; without
      // this each tick runs a needless read. An uncertain scope doesn't count: a hook that sets it
      // looks like a move on every save, and the slug may be in use in other scopes by now.
      if (isUnchanged && !where) {
        return storedSlug
      }

      // It must be unique: reject a collision rather than silently changing it,
      // only generated values are automatically deduped.
      if (
        collection &&
        (await fieldValueExists({
          id: originalDoc?.id,
          collection: collection.slug,
          draftsEnabled: hasDraftsEnabled(collection),
          field: name,
          locale,
          overrideAccess,
          req,
          value: slug,
          where,
        }))
      ) {
        throw new ValidationError(
          { errors: [{ message: req.t('error:valueMustBeUnique'), path: name }] },
          req.t,
        )
      }

      return slug
    }

    // Derive an empty slug from its source, when present.
    // Dedupe so two documents don't both claim it if they have the same source value.
    // Globals have no collection to dedupe against.
    const source = useAsSlug ? data?.[useAsSlug] : undefined
    const derived = source ? await slugify(source) : undefined

    if (hasValue(derived)) {
      if (!collection) {
        return derived
      }

      return await getUniqueFieldValue({
        id: originalDoc?.id,
        collection: collection.slug,
        draftsEnabled: hasDraftsEnabled(collection),
        field: name,
        locale,
        overrideAccess,
        req,
        value: derived as string,
        where: await getWhere(),
      })
    }

    // No usable source: keep a stored value, otherwise fall back to `<singular>-<N>`.
    if (storedSlugHasValue) {
      return storedSlug
    }

    if (!collection) {
      return undefined
    }

    return await getSlugFallbackValue({
      collection,
      field: name,
      locale,
      overrideAccess,
      req,
      slugify,
      where: await getWhere(),
    })
  }
