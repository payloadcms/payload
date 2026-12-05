import type { FlattenedField, RelationshipField, UploadField } from 'payload'

import type { DrizzleAdapter } from '../types.js'

type ResolvedRelationshipPath = {
  arrayPositionIndices: number[]
  field: RelationshipField | UploadField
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
 * segments. Blocks can share a field name, so each block's field is tried until one resolves.
 *
 * @example `blocks.directors` resolves to the stored path `blocks.%.directors`.
 */
export function resolveRelationshipPath({
  adapter,
  fields,
  locale,
  parentIsLocalized,
  path,
  pathPrefix = '',
}: {
  adapter: DrizzleAdapter
  fields: FlattenedField[]
  locale?: string
  parentIsLocalized: boolean
  path: string
  pathPrefix?: string
}): null | ResolvedRelationshipPath {
  const localeCodes = adapter.payload.config.localization
    ? adapter.payload.config.localization.localeCodes
    : []

  const resolveSegments = ({
    arrayPositionIndices,
    currentField,
    currentFields,
    isLocalized,
    locale,
    resolvedPath,
    segments,
  }: {
    arrayPositionIndices: number[]
    currentField?: FlattenedField
    currentFields: FlattenedField[]
    isLocalized: boolean
    locale?: string
    resolvedPath: string
    segments: string[]
  }): null | ResolvedRelationshipPath => {
    if (segments.length === 0) {
      if (
        !currentField ||
        (currentField.type !== 'relationship' && currentField.type !== 'upload')
      ) {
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

    const [segment, ...remainingSegments] = segments
    const candidates = currentFields.filter(({ name }) => name === segment)

    if (candidates.length === 0) {
      if (isLocalized && localeCodes.includes(segment)) {
        return resolveSegments({
          arrayPositionIndices,
          currentField,
          currentFields,
          isLocalized,
          locale: segment,
          resolvedPath,
          segments: remainingSegments,
        })
      }

      return null
    }

    for (const field of candidates) {
      const fieldPath = appendFieldToStoragePath({ field, path: resolvedPath })

      const resolved = resolveSegments({
        arrayPositionIndices:
          field.type === 'array' || field.type === 'blocks'
            ? [...arrayPositionIndices, fieldPath.split('.').length - 1]
            : arrayPositionIndices,
        currentField: field,
        currentFields: getChildFields({ adapter, field }),
        isLocalized: isLocalized || Boolean(field.localized),
        locale,
        resolvedPath: fieldPath,
        segments: remainingSegments,
      })

      if (resolved) {
        return resolved
      }
    }

    return null
  }

  return resolveSegments({
    arrayPositionIndices: [],
    currentFields: fields,
    isLocalized: parentIsLocalized,
    locale,
    resolvedPath: pathPrefix,
    segments: path.split('.'),
  })
}

/**
 * Returns the fields nested in a field, such as a group's fields or every field of a blocks
 * field's blocks.
 */
function getChildFields({
  adapter,
  field,
}: {
  adapter: DrizzleAdapter
  field: FlattenedField
}): FlattenedField[] {
  if ('flattenedFields' in field) {
    return field.flattenedFields
  }

  if (field.type === 'blocks') {
    return (field.blockReferences ?? field.blocks).flatMap((block) =>
      typeof block === 'string'
        ? adapter.payload.blocks[block].flattenedFields
        : block.flattenedFields,
    )
  }

  return []
}
