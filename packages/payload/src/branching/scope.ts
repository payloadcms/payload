import type { CollectionConfig } from '../collections/config/types.js'
import type { Access } from '../config/types.js'
import type { SingleRelationshipField } from '../fields/config/types.js'
import type { GlobalConfig } from '../globals/config/types.js'
import type { PayloadRequest, Where } from '../types/index.js'
import type { BranchScope } from './types.js'

import { defaultAccess } from '../auth/defaultAccess.js'
import { Forbidden } from '../errors/index.js'
import { extractRelationshipID } from '../utilities/extractRelationshipID.js'
import { loadBranchRow, peekBranchRow, resolveBranch } from './resolveBranch.js'
import { MAIN_BRANCH } from './types.js'

const ownerID = (value: unknown) =>
  extractRelationshipID({
    relationship: value && typeof value === 'object' && 'id' in value ? value.id : value,
  })

// Jobs use the scheduling user's current access independently of any selection
// on the request that happened to start the worker.
export const skipScopeSelection = Symbol('skipScopeSelection')

const allowedScopes = async ({ req, scope }: { req: PayloadRequest; scope: BranchScope }) => {
  const ids = await scope.getAccessibleScopes({ req })
  if (ids !== null && !Array.isArray(ids)) {
    return []
  }
  const selected =
    req.context && skipScopeSelection in req.context ? null : await scope.getCurrentScope?.({ req })
  if (selected == null) {
    return ids
  }
  return ids === null || ids.some((id) => String(id) === String(selected)) ? [selected] : []
}

export const branchScopeAccess: Access = async ({ req }) => {
  const scope = req.payload.config.branching.scope
  if (!scope) {
    return true
  }
  const ids = await allowedScopes({ req, scope })
  if (ids === null) {
    return { [scope.field.name]: { exists: true } }
  }
  return ids.length ? { [scope.field.name]: { in: ids } } : false
}

export const branchScopeField = ({ scope }: { scope: BranchScope }): SingleRelationshipField => ({
  name: scope.field.name,
  type: 'relationship',
  access: { update: () => false },
  admin: { allowCreate: false, allowEdit: false, position: 'sidebar' },
  defaultValue: ({ req }) => scope.getCurrentScope?.({ req }) ?? null,
  filterOptions: async ({ req }) => {
    const ids = await allowedScopes({ req, scope })
    return ids === null ? true : ids.length ? { id: { in: ids } } : false
  },
  hooks: {
    beforeChange: [
      async ({ operation, originalDoc, overrideAccess, req, value }) => {
        const id = ownerID(value)
        if (operation === 'update') {
          const previous = ownerID(originalDoc?.[scope.field.name])
          if (previous === undefined || (value !== undefined && id !== previous)) {
            throw new Forbidden(req.t)
          }
          return previous
        }
        const trusted = overrideAccess && !req.user
        const ids = trusted ? null : await allowedScopes({ req, scope })
        if (id === undefined || (ids && !ids.some((allowed) => String(allowed) === String(id)))) {
          throw new Forbidden(req.t)
        }
        const exists = await req.payload.db.findOne({
          collection: scope.field.relationTo,
          req,
          where: { id: { equals: id } },
        })
        if (!exists) {
          throw new Forbidden(req.t)
        }
        return id
      },
    ],
  },
  index: true,
  label: scope.field.label,
  maxDepth: 0,
  relationTo: scope.field.relationTo,
  required: true,
  // Validate membership and existence above. The owner collection's read
  // access can be narrower than the user's membership.
  validate: (value, { req }) => ownerID(value) !== undefined || req.t('validation:required'),
})

export const getBranchScopeID = async ({
  branch,
  req,
}: {
  branch: string
  req: PayloadRequest
}) => {
  const scope = req.payload.config.branching.scope
  const row = await loadBranchRow({ branch, req })
  const id = scope && ownerID(row?.[scope.field.name])
  if (id === undefined) {
    throw new Forbidden(req.t)
  }
  return id
}

// The same constraint must apply to inherited main rows, drafts and synchronous joins.
export const scopeWhere = ({
  branch,
  req,
  version,
  where,
}: {
  branch: string
  req: Partial<PayloadRequest>
  version?: boolean
  where?: Where
}): Where => {
  const scope = req.payload?.config?.branching?.scope
  if (!scope || branch === MAIN_BRANCH) {
    return where ?? {}
  }
  const id = ownerID(peekBranchRow({ branch, req })?.[scope.field.name])
  if (id === undefined) {
    throw new Forbidden(req.t)
  }
  const path = version ? `version.${scope.field.name}` : scope.field.name
  return { and: [...(where ? [where] : []), { [path]: { equals: id } }] }
}

export const assertScopeOwner = ({
  data,
  fieldName,
  owner,
  req,
}: {
  data: Record<string, unknown>
  fieldName: string
  owner: number | string
  req: PayloadRequest
}) => {
  const value = ownerID(data[fieldName])
  if (value === undefined || String(value) !== String(owner)) {
    throw new Forbidden(req.t)
  }
}

// Excluding an entity from branching makes writes hit main. Refuse them explicitly,
// including for trusted hooks and Local API calls that skip ordinary access.
const mainOnly =
  (access: Access | undefined): Access =>
  (args) =>
    resolveBranch({ req: args.req }) === MAIN_BRANCH && (access ?? defaultAccess)(args)

export const protectSharedCollection = ({ collection }: { collection: CollectionConfig }) => {
  collection.access = {
    ...collection.access,
    create: mainOnly(collection.access?.create),
    delete: mainOnly(collection.access?.delete),
    update: mainOnly(collection.access?.update),
  }
  collection.hooks = {
    ...collection.hooks,
    beforeOperation: [
      ({ operation, req }) => {
        if (
          ['create', 'delete', 'restoreVersion', 'update'].includes(operation) &&
          resolveBranch({ req }) !== MAIN_BRANCH
        ) {
          throw new Forbidden(req.t)
        }
      },
      ...(collection.hooks?.beforeOperation ?? []),
    ],
  }
}

export const protectSharedGlobal = ({ global }: { global: GlobalConfig }) => {
  global.access = { ...global.access, update: mainOnly(global.access?.update) }
  global.hooks = {
    ...global.hooks,
    beforeOperation: [
      ({ operation, req }) => {
        if (
          (operation === 'update' || operation === 'restoreVersion') &&
          resolveBranch({ req }) !== MAIN_BRANCH
        ) {
          throw new Forbidden(req.t)
        }
      },
      ...(global.hooks?.beforeOperation ?? []),
    ],
  }
}
