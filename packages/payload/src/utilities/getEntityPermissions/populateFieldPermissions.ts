import type {
  BlockPermissions,
  BlocksPermissions,
  CollectionPermission,
  FieldPermissions,
  FieldsPermissions,
  GlobalPermission,
  Permission,
} from '../../auth/types.js'
import type { SanitizedCollectionConfig } from '../../collections/config/types.js'
import type { SanitizedGlobalConfig } from '../../globals/config/types.js'
import type { DefaultDocumentIDType } from '../../index.js'
import type { AllOperations, JsonObject, PayloadRequest } from '../../types/index.js'

import { type Field, tabHasName } from '../../fields/config/types.js'
import { getAccessOperationRequest } from '../getAccessOperationRequest.js'
import { markRecursiveBlockBoundary } from '../sanitizePermissions.js'

const isThenable = (value: unknown): value is Promise<unknown> =>
  value != null && typeof (value as { then?: unknown }).then === 'function'

type BlockConfig = { fields: Field[] }

/**
 * Shares block permission subtrees within one entity calculation.
 * A block's subtree depends only on the permissions it inherits and on which active ancestors
 * can occur inside it again (those become recursion boundaries), so occurrences agreeing on
 * both share one object instead of expanding the same subtree again.
 */
export type BlockPermissionCache = {
  /**
   * Groups of blocks that can contain each other, directly or through other blocks.
   * `null` for a block outside any such group.
   */
  components: WeakMap<object, null | object>
  /** Identities of active blocks and pending access results, used in cache keys */
  ids: WeakMap<object, number>
  nextId: number
  permissions: WeakMap<object, Map<string, BlockPermissions>>
  shared: WeakSet<object>
}

export const createBlockPermissionCache = (): BlockPermissionCache => ({
  components: new WeakMap(),
  ids: new WeakMap(),
  nextId: 0,
  permissions: new WeakMap(),
  shared: new WeakSet(),
})

/**
 * Collects the blocks that fields reference directly, without descending into those blocks.
 */
const collectChildBlocks = ({
  children,
  fields,
  req,
}: {
  children: Set<BlockConfig>
  fields: Field[]
  req: PayloadRequest
}): void => {
  for (const field of fields) {
    if (field.type === 'blocks') {
      for (const _block of field.blocks) {
        const block = typeof _block === 'string' ? req.payload.blocks[_block] : _block

        if (block) {
          children.add(block)
        }
      }
    }

    if ('fields' in field && field.fields) {
      collectChildBlocks({ children, fields: field.fields, req })
    }

    if (field.type === 'tabs') {
      for (const tab of field.tabs) {
        collectChildBlocks({ children, fields: tab.fields, req })
      }
    }
  }
}

/**
 * Assigns every block reachable from `block` to its group of mutually containing blocks
 * (strongly connected components, Tarjan's algorithm). Blocks assigned by an earlier call are
 * complete and skipped.
 */
const assignBlockComponents = ({
  block,
  blockPermissionCache,
  req,
}: {
  block: BlockConfig
  blockPermissionCache: BlockPermissionCache
  req: PayloadRequest
}): void => {
  const { components } = blockPermissionCache
  const index = new Map<BlockConfig, number>()
  const lowLink = new Map<BlockConfig, number>()
  const stack: BlockConfig[] = []
  const onStack = new Set<BlockConfig>()

  const visit = (current: BlockConfig): void => {
    index.set(current, index.size)
    lowLink.set(current, index.get(current)!)
    stack.push(current)
    onStack.add(current)

    const children = new Set<BlockConfig>()
    collectChildBlocks({ children, fields: current.fields, req })
    for (const child of children) {
      if (components.has(child)) {
        continue
      }

      if (!index.has(child)) {
        visit(child)
        lowLink.set(current, Math.min(lowLink.get(current)!, lowLink.get(child)!))
      } else if (onStack.has(child)) {
        lowLink.set(current, Math.min(lowLink.get(current)!, index.get(child)!))
      }
    }

    if (lowLink.get(current) === index.get(current)) {
      const members: BlockConfig[] = []
      let member: BlockConfig
      do {
        member = stack.pop()!
        onStack.delete(member)
        members.push(member)
      } while (member !== current)

      // A block alone in its group never meets an active copy of itself here: an active
      // occurrence is denied before its subtree is looked up.
      const component = members.length > 1 ? {} : null
      for (const groupMember of members) {
        components.set(groupMember, component)
      }
    }
  }

  visit(block)
}

const getIdentity = ({
  blockPermissionCache,
  value,
}: {
  blockPermissionCache: BlockPermissionCache
  value: object
}): number => {
  let id = blockPermissionCache.ids.get(value)
  if (id === undefined) {
    id = blockPermissionCache.nextId++
    blockPermissionCache.ids.set(value, id)
  }

  return id
}

/**
 * Identifies the active ancestors that can occur inside this block's subtree, the only part of
 * the ancestor path its permissions depend on. Every active ancestor contains this block, so one
 * can occur inside it only if this block can contain that ancestor too: both are in one group.
 */
const getActiveBoundaryKey = ({
  activeBlocks,
  block,
  blockPermissionCache,
  req,
}: {
  activeBlocks: Set<object>
  block: BlockConfig
  blockPermissionCache: BlockPermissionCache
  req: PayloadRequest
}): string => {
  if (activeBlocks.size === 0) {
    return ''
  }

  if (!blockPermissionCache.components.has(block)) {
    assignBlockComponents({ block, blockPermissionCache, req })
  }

  const component = blockPermissionCache.components.get(block)
  if (!component) {
    return ''
  }

  const ids: number[] = []
  for (const activeBlock of activeBlocks) {
    if (blockPermissionCache.components.get(activeBlock) === component) {
      ids.push(getIdentity({ blockPermissionCache, value: activeBlock }))
    }
  }

  return ids.sort((a, b) => a - b).join(',')
}

/**
 * Helper to set a permission value that might be a promise.
 * If it's a promise, creates a chained promise that resolves to update the target,
 * stores the promise temporarily, and adds it to the promises array for later resolution.
 */
const setPermission = (
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  target: any,
  operation: AllOperations,
  value: boolean | Promise<boolean> | undefined,
  promises: Promise<void>[],
): void => {
  if (isThenable(value)) {
    // Create a single permission object that will be mutated in place
    // This ensures all references (including cached blocks) see the resolved value
    const permissionObj = { permission: value as any }
    target[operation] = permissionObj

    const permissionPromise = value.then((result) => {
      // Mutate the permission property in place so all references see the update
      permissionObj.permission = result
    })

    promises.push(permissionPromise)
  } else {
    target[operation] = { permission: value }
  }
}

/**
 * Whether a field contains, at any depth (fields, tabs and blocks), a field with an access function
 * of its own, or a block that can contain itself. Without either, every field inside only inherits,
 * so its permissions are exactly the field's own. Cached per config object.
 */
const IN_PROGRESS = Symbol('in progress')
const subtreeHasAccess = new WeakMap<object, boolean | typeof IN_PROGRESS>()

const fieldHasOwnAccess = (field: Field): boolean =>
  'access' in field &&
  Boolean(field.access) &&
  Object.values(field.access!).some((access) => typeof access === 'function')

const fieldsHaveAccess = (fields: Field[], req: PayloadRequest): boolean =>
  fields.some((child) => fieldHasOwnAccess(child) || hasAccessInside(child, req))

const hasAccessInside = (config: BlockConfig | Field, req: PayloadRequest): boolean => {
  const cached = subtreeHasAccess.get(config)

  if (cached !== undefined) {
    // A config object reached again while it is being checked can contain itself
    return cached === IN_PROGRESS ? true : cached
  }

  subtreeHasAccess.set(config, IN_PROGRESS)

  let result = 'fields' in config && Boolean(config.fields) && fieldsHaveAccess(config.fields, req)

  if (!result && 'type' in config && config.type === 'tabs') {
    result = config.tabs.some((tab) => fieldsHaveAccess(tab.fields, req))
  }

  if (!result && 'type' in config && config.type === 'blocks') {
    result = config.blocks.some((_block) => {
      const block = typeof _block === 'string' ? req.payload.blocks[_block] : _block
      return block ? hasAccessInside(block, req) : false
    })
  }

  subtreeHasAccess.set(config, result)
  return result
}

/**
 * A named field whose every operation is granted and which has no access function inside needs no
 * `fields` or `blocks`: every field inside would get the same granted permissions, and
 * `sanitizePermissions` collapses such a subtree to `true` anyway. Readers of the unsanitized tree
 * treat a missing subtree as "same as the field" (`hasReadAccessToQueryPath`).
 */
const canSkipSubtree = ({
  field,
  fieldPermissions,
  operations,
  req,
}: {
  field: Field
  fieldPermissions: FieldPermissions
  operations: AllOperations[]
  req: PayloadRequest
}): boolean =>
  operations.every(
    (operation) =>
      operation === 'delete' ||
      operation === 'readVersions' ||
      operation === 'unlock' ||
      (fieldPermissions[operation as keyof FieldPermissions] as Permission | undefined)
        ?.permission === true,
  ) && !hasAccessInside(field, req)

/**
 * Build up permissions object and run access functions for each field of an entity
 * This function is synchronous and collects all async work into the promises array
 */
export const populateFieldPermissions = ({
  id,
  activeBlocks = new Set<object>(),
  blockPermissionCache,
  collection,
  data,
  fields,
  global,
  operations,
  parentPermissionsObject,
  permissionsObject,
  promises,
  req,
}: {
  activeBlocks?: Set<object>
  blockPermissionCache: BlockPermissionCache
  /** The collection which the fields belong to. If the fields belong to a global, this will be null. */
  collection: null | SanitizedCollectionConfig
  data: JsonObject | undefined
  fields: Field[]
  /** The global which the fields belong to. If the fields belong to a collection, this will be null. */
  global: null | SanitizedGlobalConfig
  id?: DefaultDocumentIDType
  /**
   * Operations to check access for
   */
  operations: AllOperations[]
  parentPermissionsObject: CollectionPermission | FieldPermissions | GlobalPermission
  permissionsObject: FieldsPermissions
  promises: Promise<void>[]
  req: PayloadRequest
}): void => {
  for (const field of fields) {
    // Set up permissions for all operations
    for (const operation of operations) {
      const parentPermissionForOperation = (
        parentPermissionsObject[operation as keyof typeof parentPermissionsObject] as Permission
      )?.permission

      // Fields don't have all operations of a collection
      if (operation === 'delete' || operation === 'readVersions' || operation === 'unlock') {
        continue
      }

      if ('name' in field && field.name) {
        if (!permissionsObject[field.name]) {
          permissionsObject[field.name] = {}
        }
        const fieldPermissions: FieldPermissions = permissionsObject[field.name]!

        if ('access' in field && field.access && typeof field.access[operation] === 'function') {
          const accessResult = field.access[operation](
            collection
              ? {
                  id,
                  collection,
                  data,
                  doc: data,
                  req: getAccessOperationRequest({
                    operation,
                    req,
                  }),
                  // We cannot include siblingData or blockData here, as we do not have siblingData/blockData available once we reach block or array
                  // rows, as we're calculating schema permissions, which do not include individual rows.
                  // For consistency, it's thus better to never include the siblingData and blockData
                }
              : {
                  id,
                  data,
                  doc: data,
                  global: global!,
                  req: getAccessOperationRequest({
                    operation,
                    req,
                  }),
                  // We cannot include siblingData or blockData here, as we do not have siblingData/blockData available once we reach block or array
                  // rows, as we're calculating schema permissions, which do not include individual rows.
                  // For consistency, it's thus better to never include the siblingData and blockData
                },
          )

          // Handle both sync and async access results
          if (isThenable(accessResult)) {
            const booleanPromise = accessResult.then((result) => Boolean(result))
            setPermission(fieldPermissions, operation, booleanPromise, promises)
          } else {
            setPermission(fieldPermissions, operation, Boolean(accessResult), promises)
          }
        } else {
          // Inherit from parent (which might be a promise)
          setPermission(fieldPermissions, operation, parentPermissionForOperation, promises)
        }
      }
    }

    // Handle named fields with nested content
    if ('name' in field && field.name) {
      const fieldPermissions: FieldPermissions = permissionsObject[field.name]!

      if (canSkipSubtree({ field, fieldPermissions, operations, req })) {
        continue
      }

      if ('fields' in field && field.fields) {
        if (!fieldPermissions.fields) {
          fieldPermissions.fields = {}
        }

        populateFieldPermissions({
          id,
          activeBlocks,
          blockPermissionCache,
          collection,
          data,
          fields: field.fields,
          global,
          operations,
          parentPermissionsObject: fieldPermissions,
          permissionsObject: fieldPermissions.fields,
          promises,
          req,
        })
      }

      if ('blocks' in field && field.blocks?.length) {
        if (!fieldPermissions.blocks) {
          fieldPermissions.blocks = {}
        }
        const blocksPermissions: BlocksPermissions = fieldPermissions.blocks

        // Set up permissions for all operations for all blocks
        for (const operation of operations) {
          // Fields don't have all operations of a collection
          if (operation === 'delete' || operation === 'readVersions' || operation === 'unlock') {
            continue
          }

          const parentPermissionForOperation = (
            parentPermissionsObject[operation as keyof typeof parentPermissionsObject] as Permission
          )?.permission

          for (const _block of field.blocks) {
            const block = typeof _block === 'string' ? req.payload.blocks[_block] : _block

            // Skip if block doesn't exist (invalid block reference)
            if (!block) {
              continue
            }

            // Reference permissions belong to this usage: callbacks and inheritance depend on context.
            // Initialize block permissions object if needed. Never write into a shared subtree.
            if (
              !blocksPermissions[block.slug] ||
              blockPermissionCache.shared.has(blocksPermissions[block.slug]!)
            ) {
              blocksPermissions[block.slug] = {} as BlockPermissions
            }

            const blockPermission = blocksPermissions[block.slug]!

            // Set permission for this operation
            if (!blockPermission[operation]) {
              const fieldPermission =
                fieldPermissions[operation]?.permission ?? parentPermissionForOperation

              // Inherit from field permission (which might be a promise)
              setPermission(blockPermission, operation, fieldPermission, promises)
            }
          }
        }

        // Process nested content for each unique block (once per block, not once per operation)
        const processedBlocks = new Set<string>()
        for (const _block of field.blocks) {
          const block = typeof _block === 'string' ? req.payload.blocks[_block] : _block

          // Skip if block doesn't exist (invalid block reference)
          if (!block || processedBlocks.has(block.slug)) {
            continue
          }
          processedBlocks.add(block.slug)

          const blockPermission = blocksPermissions[block.slug]
          if (!blockPermission) {
            continue
          }

          if (!blockPermission.fields) {
            blockPermission.fields = {}
          }

          // A recursive reference has no finite permission subtree. Deny this occurrence
          // explicitly so sanitization cannot mistake its absent descendants for full access.
          if (activeBlocks.has(block)) {
            for (const operation of operations) {
              if (
                operation === 'create' ||
                operation === 'read' ||
                operation === 'update' ||
                operation === 'validate'
              ) {
                setPermission(blockPermission, operation, false, promises)
              }
            }
            markRecursiveBlockBoundary({ fields: blockPermission.fields })
            continue
          }

          // The subtree depends on the inherited permissions and on which active ancestors can
          // occur inside it. Occurrences agreeing on both share one subtree object. Population is
          // synchronous, so a pending inherited result is identified by its promise, which
          // resolves in place for every occurrence sharing the subtree.
          const inheritedKey = operations
            .map((operation) => {
              const permission = (
                blockPermission[operation as keyof BlockPermissions] as Permission | undefined
              )?.permission

              return `${operation}:${isThenable(permission) ? `#${getIdentity({ blockPermissionCache, value: permission })}` : permission}`
            })
            .join('|')
          const cacheKey = `${inheritedKey}|${getActiveBoundaryKey({ activeBlocks, block, blockPermissionCache, req })}`
          const cached = blockPermissionCache.permissions.get(block)?.get(cacheKey)
          if (cached) {
            blocksPermissions[block.slug] = cached
            continue
          }

          activeBlocks.add(block)
          try {
            populateFieldPermissions({
              id,
              activeBlocks,
              blockPermissionCache,
              collection,
              data,
              fields: block.fields,
              global,
              operations,
              parentPermissionsObject: blockPermission,
              permissionsObject: blockPermission.fields,
              promises,
              req,
            })
          } finally {
            activeBlocks.delete(block)
          }
          let byAccess = blockPermissionCache.permissions.get(block)
          if (!byAccess) {
            byAccess = new Map()
            blockPermissionCache.permissions.set(block, byAccess)
          }
          byAccess.set(cacheKey, blockPermission)
          blockPermissionCache.shared.add(blockPermission)
        }
      }
    }

    // Handle unnamed group fields
    if ('fields' in field && field.fields && !('name' in field && field.name)) {
      // Field does not have a name => same parentPermissionsObject
      populateFieldPermissions({
        id,
        activeBlocks,
        collection,
        data,
        fields: field.fields,
        global,
        operations,
        // Field does not have a name here => use parent permissions object
        blockPermissionCache,
        parentPermissionsObject,
        permissionsObject,
        promises,
        req,
      })
    }

    // Handle tabs fields
    if (field.type === 'tabs') {
      // Process tabs for all operations
      for (const operation of operations) {
        // Fields don't have all operations of a collection
        if (operation === 'delete' || operation === 'readVersions' || operation === 'unlock') {
          continue
        }

        const parentPermissionForOperation = (
          parentPermissionsObject[operation as keyof typeof parentPermissionsObject] as Permission
        )?.permission

        for (const tab of field.tabs) {
          if (tabHasName(tab)) {
            if (!permissionsObject[tab.name]) {
              permissionsObject[tab.name] = { fields: {} }
            }

            const tabPermissions = permissionsObject[tab.name]!
            if (!tabPermissions[operation]) {
              // Inherit from parent (which might be a promise)
              setPermission(tabPermissions, operation, parentPermissionForOperation, promises)
            }
          }
        }
      }

      for (const tab of field.tabs) {
        if (tabHasName(tab)) {
          const tabPermissions: FieldPermissions = permissionsObject[tab.name]!

          if (!tabPermissions.fields) {
            tabPermissions.fields = {}
          }

          populateFieldPermissions({
            id,
            activeBlocks,
            blockPermissionCache,
            collection,
            data,
            fields: tab.fields,
            global,
            operations,
            parentPermissionsObject: tabPermissions,
            permissionsObject: tabPermissions.fields,
            promises,
            req,
          })
        } else {
          // Tab does not have a name => same parentPermissionsObject
          populateFieldPermissions({
            id,
            activeBlocks,
            collection,
            data,
            fields: tab.fields,
            global,
            operations,
            // Tab does not have a name here => use parent permissions object
            blockPermissionCache,
            parentPermissionsObject,
            permissionsObject,
            promises,
            req,
          })
        }
      }
    }
  }
}
