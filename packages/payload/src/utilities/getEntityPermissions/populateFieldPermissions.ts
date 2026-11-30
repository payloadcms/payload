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

/**
 * Shares block permission subtrees within one entity calculation.
 * A block's subtree depends only on the permissions it inherits and on which of the blocks it
 * can reach are already active (those become recursion boundaries), so occurrences agreeing on
 * both share one object instead of expanding the same subtree again.
 */
export type BlockPermissionCache = {
  /** Identities of active blocks and pending access results, used in cache keys */
  ids: WeakMap<object, number>
  nextId: number
  permissions: WeakMap<object, Map<string, BlockPermissions>>
  reachableBlocks: WeakMap<object, Set<object>>
  shared: WeakSet<object>
}

export const createBlockPermissionCache = (): BlockPermissionCache => ({
  ids: new WeakMap(),
  nextId: 0,
  permissions: new WeakMap(),
  reachableBlocks: new WeakMap(),
  shared: new WeakSet(),
})

const collectReachableBlocks = ({
  fields,
  reachable,
  req,
}: {
  fields: Field[]
  reachable: Set<object>
  req: PayloadRequest
}): void => {
  for (const field of fields) {
    if (field.type === 'blocks') {
      for (const _block of field.blocks) {
        const block = typeof _block === 'string' ? req.payload.blocks[_block] : _block

        if (block && !reachable.has(block)) {
          reachable.add(block)
          collectReachableBlocks({ fields: block.fields, reachable, req })
        }
      }
    }

    if ('fields' in field && field.fields) {
      collectReachableBlocks({ fields: field.fields, reachable, req })
    }

    if (field.type === 'tabs') {
      for (const tab of field.tabs) {
        collectReachableBlocks({ fields: tab.fields, reachable, req })
      }
    }
  }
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
 * the ancestor path its permissions depend on.
 */
const getActiveBoundaryKey = ({
  activeBlocks,
  block,
  blockPermissionCache,
  req,
}: {
  activeBlocks: Set<object>
  block: { fields: Field[] }
  blockPermissionCache: BlockPermissionCache
  req: PayloadRequest
}): string => {
  if (activeBlocks.size === 0) {
    return ''
  }

  let reachable = blockPermissionCache.reachableBlocks.get(block)
  if (!reachable) {
    reachable = new Set()
    collectReachableBlocks({ fields: block.fields, reachable, req })
    blockPermissionCache.reachableBlocks.set(block, reachable)
  }

  const ids: number[] = []
  for (const activeBlock of activeBlocks) {
    if (reachable.has(activeBlock)) {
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

          // The subtree depends on the inherited permissions and on which reachable blocks are
          // already active. Occurrences agreeing on both share one subtree object. Population is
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
