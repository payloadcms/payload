import type { CollectionConfig } from '../collections/config/types.js'
import type { Access } from '../config/types.js'
import type { SingleRelationshipField } from '../fields/config/types.js'
import type { GlobalConfig } from '../globals/config/types.js'
import type { PayloadRequest, Where } from '../types/index.js'
import type { BranchingConfig } from './types.js'

import { defaultAccess } from '../auth/defaultAccess.js'
import { Forbidden } from '../errors/index.js'
import { extractRelationshipID } from '../utilities/extractRelationshipID.js'
import { loadBranchRow, peekBranchRow, resolveBranch } from './resolveBranch.js'
import { branchesCollectionSlug, MAIN_BRANCH } from './types.js'

type TenantConfig = NonNullable<BranchingConfig['tenant']>

const ownerID = (value: unknown) =>
  extractRelationshipID({
    relationship: value && typeof value === 'object' && 'id' in value ? value.id : value,
  })

// A cookie can narrow membership for the Admin. API clients and workers need no cookie.
const allowedTenants = ({ req, tenant }: { req: PayloadRequest; tenant: TenantConfig }) => {
  const ids = tenant.getTenantIDs({ req })
  const selected = tenant.getSelectedTenant({ req })
  if (selected === null) {
    return ids
  }
  return ids === null || ids.some((id) => String(id) === String(selected)) ? [selected] : []
}

export const branchTenantAccess: Access = ({ req }) => {
  const tenant = req.payload.config.branching.tenant
  if (!tenant) {
    return true
  }
  const ids = allowedTenants({ req, tenant })
  if (ids === null) {
    return { tenant: { exists: true } }
  }
  return ids.length ? { tenant: { in: ids } } : false
}

export const branchTenantField = ({
  tenant,
}: {
  tenant: TenantConfig
}): SingleRelationshipField => ({
  name: 'tenant',
  type: 'relationship',
  access: { update: () => false },
  admin: { allowCreate: false, allowEdit: false, position: 'sidebar' },
  defaultValue: ({ req }) => tenant.getSelectedTenant({ req }),
  filterOptions: ({ req }) => {
    const ids = allowedTenants({ req, tenant })
    return ids === null ? true : ids.length ? { id: { in: ids } } : false
  },
  hooks: {
    beforeChange: [
      async ({ operation, originalDoc, overrideAccess, req, value }) => {
        const id = ownerID(value)
        if (operation === 'update') {
          const previous = ownerID(originalDoc?.tenant)
          if (previous === undefined || (value !== undefined && id !== previous)) {
            throw new Forbidden(req.t)
          }
          return previous
        }
        const ids = allowedTenants({ req, tenant })
        const trusted = overrideAccess && !req.user
        if (
          id === undefined ||
          (!trusted && ids && !ids.some((allowed) => String(allowed) === String(id)))
        ) {
          throw new Forbidden(req.t)
        }
        const exists = await req.payload.db.findOne({
          collection: tenant.tenantsSlug,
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
  maxDepth: 0,
  relationTo: tenant.tenantsSlug,
  required: true,
  // Validate membership and existence above. The tenant collection's read
  // access can be narrower than the user's membership.
  validate: (value, { req }) => ownerID(value) !== undefined || req.t('validation:required'),
})

export const getBranchTenant = async ({ branch, req }: { branch: string; req: PayloadRequest }) => {
  const row = await loadBranchRow({ branch, req })
  const id = ownerID(row?.tenant)
  if (id === undefined) {
    throw new Forbidden(req.t)
  }
  return id
}

// The same constraint must apply to inherited main rows, drafts and synchronous joins.
export const tenantWhere = ({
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
  const tenant = req.payload?.config?.branching?.tenant
  if (!tenant || branch === MAIN_BRANCH) {
    return where ?? {}
  }
  const id = ownerID(peekBranchRow({ branch, req })?.tenant)
  if (id === undefined) {
    throw new Forbidden(req.t)
  }
  const path = version ? `version.${tenant.fieldName}` : tenant.fieldName
  return { and: [...(where ? [where] : []), { [path]: { equals: id } }] }
}

export const assertTenantOwner = ({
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

export const protectSharedCollection = ({
  collection,
  isTenants,
}: {
  collection: CollectionConfig
  isTenants: boolean
}) => {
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
  if (isTenants) {
    collection.hooks.beforeDelete = [
      async ({ id, req }) => {
        const branch = await req.payload.db.findOne({
          collection: branchesCollectionSlug,
          req,
          where: { tenant: { equals: id } },
        })
        if (branch) {
          throw new Forbidden(req.t)
        }
      },
      ...(collection.hooks.beforeDelete ?? []),
    ]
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
