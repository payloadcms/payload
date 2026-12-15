import type { MarkOptional } from 'ts-essentials'

import type {
  CollectionPermission,
  FieldPermissions,
  FieldsPermissions,
  GlobalPermission,
  Permissions,
  SanitizedBlocksPermissions,
  SanitizedFieldPermissions,
  SanitizedFieldsPermissions,
  SanitizedPermissions,
} from '../auth/types.js'

// Field names cannot contain a period. Keep this false value through sanitization,
// then remove it after empty-object cleanup so a recursive boundary retains `fields: {}`.
const recursiveBlockBoundaryKey = '\u0000payload.recursive-block-boundary'

export const markRecursiveBlockBoundary = ({
  fields,
}: {
  fields: FieldsPermissions
}): FieldsPermissions => {
  Object.defineProperty(fields, recursiveBlockBoundaryKey, {
    configurable: true,
    enumerable: true,
    value: false,
  })

  return fields
}

/**
 * Block subtrees can be shared between occurrences. Sanitizing mutates a node, so each node is
 * sanitized once and later occurrences reuse its result instead of re-reading the mutated node.
 */
type SanitizedNodes = WeakMap<object, boolean>

function checkAndSanitizeFieldsPermssions({
  data,
  sanitizedNodes,
}: {
  data: FieldsPermissions
  sanitizedNodes: SanitizedNodes
}): boolean {
  const sanitized = sanitizedNodes.get(data)
  if (sanitized !== undefined) {
    return sanitized
  }

  let allFieldPermissionsTrue = true
  for (const key in data) {
    if (typeof data[key] === 'object') {
      if (!checkAndSanitizePermissions({ data: data[key], sanitizedNodes })) {
        allFieldPermissionsTrue = false
      } else {
        ;(data[key] as unknown as SanitizedFieldPermissions) = true
      }
    } else if (data[key] !== true) {
      allFieldPermissionsTrue = false
    }
  }

  sanitizedNodes.set(data, allFieldPermissionsTrue)
  // If all values are true or it's an empty object, return true
  return allFieldPermissionsTrue
}

/**
 * Sanitizes one block's permissions in place. Returns false if any of them is not fully granted.
 */
function checkAndSanitizeBlockPermissions({
  block,
  sanitizedNodes,
}: {
  block: Record<string, any>
  sanitizedNodes: SanitizedNodes
}): boolean {
  const sanitized = sanitizedNodes.get(block)
  if (sanitized !== undefined) {
    return sanitized
  }

  let blockPermissions = true
  for (const key in block) {
    /**
     * Check fields in nested blocks
     */
    if (key === 'fields') {
      if (block.fields) {
        const blockFields = block.fields
        if (
          typeof blockFields === 'object' &&
          Object.keys(blockFields).length === 0 &&
          Object.keys(block).length === 1
        ) {
          markRecursiveBlockBoundary({ fields: blockFields })
        }

        if (!checkAndSanitizeFieldsPermssions({ data: block.fields, sanitizedNodes })) {
          blockPermissions = false
        } else {
          ;(block.fields as unknown as SanitizedFieldsPermissions) = true
        }
      }
    } else {
      if (typeof block[key] === 'object') {
        /**
         * Check Permissions in nested blocks
         */
        if (isPermissionObject(block[key])) {
          if (block[key]['permission'] === true && !('where' in block[key])) {
            // If the permission is true and there is no where clause, set the key to true
            block[key] = true
            continue
          } else if (block[key]['permission'] === true && 'where' in block[key]) {
            // otherwise do nothing so we can keep the where clause
            blockPermissions = false
          } else {
            blockPermissions = false
            block[key] = false
            delete block[key]
            continue
          }
        } else {
          throw new Error('Unexpected object in block permissions')
        }
      }
    }
  }

  sanitizedNodes.set(block, blockPermissions)
  return blockPermissions
}

/**
 * Check if all permissions in a FieldPermissions, CollectionPermission or GlobalPermission object are true.
 * If nested fields or blocks are present, the function will recursively check those as well.
 */
function checkAndSanitizePermissions({
  data: _data,
  sanitizedNodes,
}: {
  data: CollectionPermission | FieldPermissions | GlobalPermission
  sanitizedNodes: SanitizedNodes
}): boolean {
  const data = _data as Record<string, any>
  const sanitized = sanitizedNodes.get(data)
  if (sanitized !== undefined) {
    return sanitized
  }

  /**
   * Check blocks permissions
   */
  let blocksPermissions = true
  if ('blocks' in data && data.blocks) {
    for (const blockSlug in data.blocks) {
      if (typeof data.blocks[blockSlug] === 'object') {
        if (
          data.blocks[blockSlug] !== null &&
          !checkAndSanitizeBlockPermissions({ block: data.blocks[blockSlug], sanitizedNodes })
        ) {
          blocksPermissions = false
        }
      } else if (data.blocks[blockSlug] !== true) {
        // If any value is not true, return false
        blocksPermissions = false
        delete data.blocks[blockSlug]
      }
    }
    if (blocksPermissions) {
      ;(data.blocks as unknown as SanitizedBlocksPermissions) = true
    }
  }

  /**
   * Check nested Fields permissions
   */
  let fieldsPermissions = true
  if (data.fields) {
    if (!checkAndSanitizeFieldsPermssions({ data: data.fields, sanitizedNodes })) {
      fieldsPermissions = false
    } else {
      ;(data.fields as unknown as SanitizedFieldsPermissions) = true
    }
  }

  /**
   * Check other Permissions objects (e.g. read, write)
   */
  let otherPermissions = true
  for (const key in data) {
    if (key === 'fields' || key === 'blocks') {
      continue
    }
    if (typeof data[key] === 'object') {
      if (isPermissionObject(data[key])) {
        if (data[key]['permission'] === true && !('where' in data[key])) {
          // If the permission is true and there is no where clause, set the key to true
          data[key] = true
          continue
        } else if (data[key]['permission'] === true && 'where' in data[key]) {
          // otherwise do nothing so we can keep the where clause
          otherPermissions = false
        } else {
          otherPermissions = false
          data[key] = false
          delete data[key]
          continue
        }
      } else {
        // eslint-disable-next-line no-console
        console.error('Unexpected object in fields permissions', data, 'key:', key)
        throw new Error('Unexpected object in fields permissions')
      }
    } else if (data[key] !== true) {
      // If any value is not true, return false
      otherPermissions = false
    }
  }

  const result = fieldsPermissions && blocksPermissions && otherPermissions
  sanitizedNodes.set(data, result)
  // If all values are true or it's an empty object, return true
  return result
}

/**
 * On an entity the user can neither create nor update, the form is read-only, so a field's create,
 * update and validate permissions decide nothing: only read does. These helpers give such an entity
 * field permissions that mirror read, so every readable subtree collapses to `true`, as it does for a
 * user with full access. Without it a read-only user gets the full field tree, with `{ read: true }`
 * on every field of every block, and every admin page computes, sanitizes and sends it.
 *
 * Block subtrees are shared between entities (and with entities the user can update), so these
 * helpers never mutate a node: they return `true` or a new object, once per node.
 */
type ReadOnlyNodes = WeakMap<object, unknown>

const hasRecursiveBlockBoundary = (fields: object): boolean =>
  Object.hasOwn(fields, recursiveBlockBoundaryKey)

function readOnlyFieldsPermissions(
  fields: Record<string, unknown>,
  nodes: ReadOnlyNodes,
): Record<string, unknown> | true {
  if (hasRecursiveBlockBoundary(fields)) {
    return fields
  }
  if (nodes.has(fields)) {
    return nodes.get(fields) as Record<string, unknown> | true
  }

  const result: Record<string, unknown> = {}
  let allTrue = true
  for (const key in fields) {
    const value = fields[key]
    const readOnly =
      typeof value === 'object' && value !== null
        ? readOnlyPermissions(value as Record<string, unknown>, nodes)
        : value
    result[key] = readOnly
    if (readOnly !== true) {
      allTrue = false
    }
  }

  const collapsed = allTrue ? true : result
  nodes.set(fields, collapsed)
  return collapsed
}

/** A field's or a block's permissions: `true` when it and everything inside it can be read. */
function readOnlyPermissions(
  node: Record<string, unknown>,
  nodes: ReadOnlyNodes,
): Record<string, unknown> | true {
  if (node.read !== true) {
    return node
  }
  if (nodes.has(node)) {
    return nodes.get(node) as Record<string, unknown> | true
  }

  const fields =
    typeof node.fields === 'object' && node.fields !== null
      ? readOnlyFieldsPermissions(node.fields as Record<string, unknown>, nodes)
      : true
  const blocks =
    typeof node.blocks === 'object' && node.blocks !== null
      ? readOnlyFieldsPermissions(node.blocks as Record<string, unknown>, nodes)
      : true

  const collapsed =
    fields === true && blocks === true
      ? true
      : {
          ...node,
          ...('blocks' in node ? { blocks } : {}),
          ...('fields' in node ? { fields } : {}),
        }
  nodes.set(node, collapsed)
  return collapsed
}

function collapseReadOnlyEntities(entities: Record<string, any>, nodes: ReadOnlyNodes): void {
  for (const slug in entities) {
    const entity = entities[slug]
    if (
      typeof entity === 'object' &&
      entity !== null &&
      entity.create === undefined &&
      entity.update === undefined &&
      typeof entity.fields === 'object' &&
      entity.fields !== null
    ) {
      entity.fields = readOnlyFieldsPermissions(entity.fields, nodes)
    }
  }
}

/**
 * Check if an object is a permission object.
 */
function isPermissionObject(data: unknown): boolean {
  return (
    typeof data === 'object' && 'permission' in data! && typeof data['permission'] === 'boolean'
  )
}

/**
 * Recursively remove empty objects from an object. Shared nodes are cleaned once.
 */
function cleanEmptyObjects({
  cleaned,
  obj,
  recursiveBlockBoundaries,
}: {
  cleaned: WeakSet<object>
  obj: any
  recursiveBlockBoundaries: Record<string, unknown>[]
}): Record<string, unknown> {
  if (cleaned.has(obj)) {
    return obj
  }
  cleaned.add(obj)

  if (Object.hasOwn(obj, recursiveBlockBoundaryKey)) {
    recursiveBlockBoundaries.push(obj)
  }

  Object.keys(obj).forEach((key) => {
    if (typeof obj[key] === 'object' && obj[key] !== null) {
      // Recursive call
      cleanEmptyObjects({ cleaned, obj: obj[key], recursiveBlockBoundaries })
      if (Object.keys(obj[key]).length === 0) {
        // Delete the key if the object is empty
        delete obj[key]
      }
    } else if (obj[key] === null || obj[key] === undefined) {
      delete obj[key]
    }
  })

  return obj
}

export function recursivelySanitizeCollections(obj: Permissions['collections']): void {
  if (typeof obj !== 'object') {
    return
  }

  const collectionPermissions = Object.values(obj)

  const sanitizedNodes: SanitizedNodes = new WeakMap()
  for (const collectionPermission of collectionPermissions) {
    checkAndSanitizePermissions({ data: collectionPermission, sanitizedNodes })
  }
}

export function recursivelySanitizeGlobals(obj: Permissions['globals']): void {
  if (typeof obj !== 'object') {
    return
  }

  const globalPermissions = Object.values(obj)

  const sanitizedNodes: SanitizedNodes = new WeakMap()
  for (const globalPermission of globalPermissions) {
    checkAndSanitizePermissions({ data: globalPermission, sanitizedNodes })
  }
}

/**
 * Recursively remove empty objects and false values from an object.
 *
 * @internal
 */
export function sanitizePermissions(
  data: MarkOptional<Permissions, 'canAccessAdmin'>,
): SanitizedPermissions {
  if (data.canAccessAdmin === false) {
    delete data.canAccessAdmin
  }

  // One cache across collections and globals, which can share nodes.
  const sanitizedNodes: SanitizedNodes = new WeakMap()
  for (const entities of [data.collections, data.globals]) {
    if (typeof entities === 'object' && entities !== null) {
      for (const entityPermissions of Object.values(entities)) {
        checkAndSanitizePermissions({ data: entityPermissions, sanitizedNodes })
      }
    }
  }

  const readOnlyNodes: ReadOnlyNodes = new WeakMap()
  for (const entities of [data.collections, data.globals]) {
    if (typeof entities === 'object' && entities !== null) {
      collapseReadOnlyEntities(entities, readOnlyNodes)
    }
  }

  // Run clean up of empty objects at the end
  const recursiveBlockBoundaries: Record<string, unknown>[] = []
  cleanEmptyObjects({ cleaned: new WeakSet(), obj: data, recursiveBlockBoundaries })
  for (const fields of recursiveBlockBoundaries) {
    delete fields[recursiveBlockBoundaryKey]
  }

  return data as unknown as SanitizedPermissions
}
