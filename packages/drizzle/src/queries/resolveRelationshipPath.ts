import type { FlattenedField, RelationshipField, UploadField } from 'payload'

import type { DrizzleAdapter } from '../types.js'

type Args = {
  adapter: DrizzleAdapter
  fields: FlattenedField[]
  locale?: string
  parentIsLocalized: boolean
  path: string
  pathPrefix?: string
}

type ResolvedFieldPath<TField extends FlattenedField = FlattenedField> = {
  arrayPositionIndices: number[]
  field: TField
  isLocalized: boolean
  locale?: string
  path: string
}

/**
 * Adds a field to the path used by Drizzle's shared relationship, text, and number tables.
 * Array and block entries are stored with a numeric position, represented by `%` while querying.
 *
 * @example `blocks` becomes `blocks.%` and then `directors` becomes
 * `blocks.%.directors`.
 */
export function appendFieldToStoragePath({
  field,
  path = '',
}: {
  field: FlattenedField
  path?: string
}): string {
  const pathSegments = path ? [path.replace(/\.$/, ''), field.name] : [field.name]

  if (field.type === 'array' || field.type === 'blocks') {
    pathSegments.push('%')
  }

  return pathSegments.join('.')
}

/**
 * Resolves a schema path to the relationship field and the path stored in the collection's shared
 * relationships table. This understands groups, tabs, arrays, blocks, and explicit locale
 * segments.
 *
 * @example `blocks.directors` resolves to the stored path `blocks.%.directors`.
 */
export function resolveRelationshipPath(
  args: Args,
): null | ResolvedFieldPath<RelationshipField | UploadField> {
  // A complete path in an earlier block takes precedence even if it ends in a different field type.
  const resolved = resolveFieldPath(args)
  if (resolved?.field.type !== 'relationship' && resolved?.field.type !== 'upload') {
    return null
  }

  return { ...resolved, field: resolved.field }
}

function resolveFieldPath({
  adapter,
  fields,
  locale,
  parentIsLocalized,
  path,
  pathPrefix = '',
}: Args): null | ResolvedFieldPath {
  const localeCodes = adapter.payload.config.localization
    ? adapter.payload.config.localization.localeCodes
    : []
  const pathSegments = path.split('.')
  let currentField: FlattenedField | undefined
  let currentFields = fields
  let isLocalized = parentIsLocalized
  let resolvedPath = pathPrefix
  const arrayPositionIndices: number[] = []

  for (const [index, segment] of pathSegments.entries()) {
    const field = currentFields.find(({ name }) => name === segment)

    if (!field && isLocalized && localeCodes.includes(segment)) {
      locale = segment
      continue
    }

    if (!field) {
      return null
    }

    currentField = field
    resolvedPath = appendFieldToStoragePath({ field, path: resolvedPath })

    if (field.type === 'array' || field.type === 'blocks') {
      arrayPositionIndices.push(resolvedPath.split('.').length - 1)
    }

    isLocalized = isLocalized || Boolean(field.localized)

    if (index === pathSegments.length - 1) {
      break
    }

    if ('flattenedFields' in field) {
      currentFields = field.flattenedFields
    } else if (field.type === 'blocks') {
      // Blocks can share a group or tab name without sharing all of its fields.
      const remainingPath = pathSegments.slice(index + 1).join('.')
      for (const entry of field.blocks) {
        const block = typeof entry === 'string' ? adapter.payload.blocks[entry] : entry
        const resolved = resolveFieldPath({
          adapter,
          fields: block.flattenedFields,
          locale,
          parentIsLocalized: isLocalized,
          path: remainingPath,
          pathPrefix: resolvedPath,
        })
        if (resolved) {
          return {
            ...resolved,
            arrayPositionIndices: [...arrayPositionIndices, ...resolved.arrayPositionIndices],
          }
        }
      }
      return null
    } else {
      currentFields = []
    }
  }

  if (!currentField) {
    return null
  }

  return {
    arrayPositionIndices,
    field: currentField,
    isLocalized,
    locale,
    path: resolvedPath,
  }
}
