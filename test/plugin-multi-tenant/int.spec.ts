import type { DefaultDocumentIDType, PaginatedDocs, ServerAdapter, User } from 'payload'

import { ValidationError } from 'payload'
import { fileURLToPath } from 'url'
import { expect, vi } from 'vitest'

import type { RESTClient } from '../__helpers/shared/RESTClient.js'
import type { Relationship } from './payload-types.js'

import { getGlobalViewRedirect } from '../../packages/plugin-multi-tenant/src/utilities/getGlobalViewRedirect.js'
import { test } from '../__helpers/int/vitest.js'
import { devUser } from '../credentials.js'
import { multiTenantPostsAccessResultEvents } from './config.base.js'
import {
  autosaveGlobalSlug,
  menuSlug,
  multiTenantPostsSlug,
  relationshipsSlug,
  tenantsSlug,
  usersSlug,
} from './shared.js'

let token: string

const suiteOptions = {
  config: './config.ts',
  resetBetweenTests: false,
}

test.suite('@payloadcms/plugin-multi-tenant', suiteOptions, () => {
  test.beforeAll(async ({ restClientInstance: restClient }) => {
    const data = await restClient
      .POST('/users/login', {
        body: JSON.stringify({
          email: devUser.email,
          password: devUser.password,
        }),
      })
      .then((res) => res.json())

    token = data.token
  })

  test.describe('tenants', () => {
    test('should create a tenant', async ({ payload }) => {
      const tenant1 = await payload.create({
        collection: tenantsSlug,
        data: {
          name: 'tenant1',
          domain: 'tenant1.com',
        },
        overrideAccess: true,
      })

      expect(tenant1).toHaveProperty('id')
    })

    test.describe('relationships', () => {
      let anchorBarRelationships: PaginatedDocs<Relationship>
      let blueDogRelationships: PaginatedDocs<Relationship>
      let anchorBarTenantID: DefaultDocumentIDType
      let blueDogTenantID: DefaultDocumentIDType

      test.beforeEach(async ({ payload }) => {
        anchorBarRelationships = await payload.find({
          collection: 'relationships',
          overrideAccess: true,
          where: {
            'tenant.name': {
              equals: 'Anchor Bar',
            },
          },
        })

        blueDogRelationships = await payload.find({
          collection: 'relationships',
          overrideAccess: true,
          where: {
            'tenant.name': {
              equals: 'Blue Dog',
            },
          },
        })

        // @ts-expect-error unsafe access okay in test

        anchorBarTenantID = anchorBarRelationships.docs[0].tenant.id
        // @ts-expect-error unsafe access okay in test
        blueDogTenantID = blueDogRelationships.docs[0].tenant.id
      })

      test('ensure relationship document with relationship within same tenant can be created', async ({
        payload,
      }) => {
        const newRelationship = await payload.create({
          collection: 'relationships',
          data: {
            title: 'Relationship to Anchor Bar',
            // @ts-expect-error unsafe access okay in test
            relationship: anchorBarRelationships.docs[0].id,
            tenant: anchorBarTenantID,
          },
          overrideAccess: true,
          req: {
            headers: new Headers([['cookie', `payload-tenant=${anchorBarTenantID}`]]),
          },
        })

        // @ts-expect-error unsafe access okay in test
        expect(newRelationship.relationship?.title).toBe('Owned by bar with no ac')
      })

      test('ensure relationship document with relationship to different tenant cannot be created if tenant header passed', async ({
        payload,
      }) => {
        await expect(
          payload.create({
            collection: 'relationships',
            data: {
              title: 'Relationship to Blue Dog',
              // @ts-expect-error unsafe access okay in test
              relationship: blueDogRelationships.docs[0].id,
              tenant: anchorBarTenantID,
            },
            overrideAccess: true,
            req: {
              headers: new Headers([['cookie', `payload-tenant=${anchorBarTenantID}`]]),
            },
          }),
        ).rejects.toThrow('The following field is invalid: Relationship')
      })

      test('ensure relationship document with relationship to different tenant cannot be created even if no tenant header passed', async ({
        payload,
      }) => {
        // Should filter based on data.tenant instead of tenant cookie
        await expect(
          payload.create({
            collection: 'relationships',
            data: {
              title: 'Relationship to Blue Dog',
              // @ts-expect-error unsafe access okay in test
              relationship: blueDogRelationships.docs[0].id,
              tenant: anchorBarTenantID,
            },
            overrideAccess: true,
            req: {},
          }),
        ).rejects.toThrow('The following field is invalid: Relationship')
      })
    })
  })

  test.describe('access control for users with no tenant memberships', () => {
    test('should return Forbidden error (not 500) for user with no tenants', async ({
      payload,
    }) => {
      // Create a user with no tenant memberships
      const noTenantUser = await payload.create({
        collection: usersSlug,
        data: {
          email: 'no-tenants@test.com',
          password: 'test',
          tenants: [],
        },
        overrideAccess: true,
      })

      // Create a tenant and document for testing
      const tenant = await payload.create({
        collection: tenantsSlug,
        data: { name: 'Test Tenant', domain: 'test-tenant.test' },
        overrideAccess: true,
      })
      const doc = await payload.create({
        collection: relationshipsSlug,
        data: { tenant: tenant.id, title: 'Test Doc' },
        overrideAccess: true,
      })

      // User with no tenants should get a Forbidden error (clean rejection)
      // not a 500 server error (which happens with { $in: [] } on CosmosDB)
      await expect(
        payload.find({
          collection: relationshipsSlug,
          overrideAccess: false,
          user: noTenantUser,
          where: { id: { equals: doc.id } },
        }),
      ).rejects.toThrow('You are not allowed to perform this action.')

      // Cleanup
      await payload.delete({ id: doc.id, collection: relationshipsSlug, overrideAccess: true })
      await payload.delete({ id: tenant.id, collection: tenantsSlug, overrideAccess: true })
      await payload.delete({ id: noTenantUser.id, collection: usersSlug, overrideAccess: true })
    })

    test('should allow user with no tenants to access their own user document', async ({
      payload,
    }) => {
      // Create a user with no tenant memberships
      const noTenantUser = await payload.create({
        collection: usersSlug,
        data: {
          email: 'no-tenants-self@test.com',
          password: 'test',
          tenants: [],
        },
        overrideAccess: true,
      })

      // User should be able to find themselves
      const result = await payload.find({
        collection: usersSlug,
        overrideAccess: false,
        user: noTenantUser,
        where: { id: { equals: noTenantUser.id } },
      })

      expect(result.docs).toHaveLength(1)
      expect(result.docs[0]?.id).toBe(noTenantUser.id)

      // Cleanup
      await payload.delete({ id: noTenantUser.id, collection: usersSlug, overrideAccess: true })
    })

    test('should allow admin with empty tenants array to access all documents', async ({
      payload,
    }) => {
      // Create an admin user with empty tenants array
      const adminUser = await payload.create({
        collection: usersSlug,
        data: {
          email: 'admin-empty-tenants@test.com',
          password: 'test',
          roles: ['admin'],
          tenants: [],
        },
        overrideAccess: true,
      })

      // Create a tenant and document
      const tenant = await payload.create({
        collection: tenantsSlug,
        data: { name: 'Admin Test Tenant', domain: 'admin-test.test' },
        overrideAccess: true,
      })
      const doc = await payload.create({
        collection: relationshipsSlug,
        data: { tenant: tenant.id, title: 'Admin Test Doc' },
        overrideAccess: true,
      })

      // Admin should have access (userHasAccessToAllTenants returns true for super-admin)
      const result = await payload.find({
        collection: relationshipsSlug,
        overrideAccess: false,
        user: adminUser,
        where: { id: { equals: doc.id } },
      })

      expect(result.docs).toHaveLength(1)

      // Cleanup
      await payload.delete({ id: doc.id, collection: relationshipsSlug, overrideAccess: true })
      await payload.delete({ id: tenant.id, collection: tenantsSlug, overrideAccess: true })
      await payload.delete({ id: adminUser.id, collection: usersSlug, overrideAccess: true })
    })
  })

  test.describe('access control with user object passed directly', () => {
    test('should enforce tenant access when user object is fetched from database', async ({
      payload,
    }) => {
      // Create two tenants
      const tenantA = await payload.create({
        collection: tenantsSlug,
        data: { name: 'Tenant A', domain: 'tenant-a.test' },
        overrideAccess: true,
      })
      const tenantB = await payload.create({
        collection: tenantsSlug,
        data: { name: 'Tenant B', domain: 'tenant-b.test' },
        overrideAccess: true,
      })

      // Create a user assigned ONLY to Tenant A
      const user = await payload.create({
        collection: usersSlug,
        data: {
          email: 'user-tenant-a@test.com',
          password: 'test',
          tenants: [{ tenant: tenantA.id }],
        },
        overrideAccess: true,
      })

      // Create a document in Tenant B (user should NOT have access)
      const doc = await payload.create({
        collection: relationshipsSlug,
        data: { tenant: tenantB.id, title: 'Tenant B Doc' },
        overrideAccess: true,
      })

      // Fetch user from database - this returns a user WITHOUT .collection property
      // Bug: when user.collection is undefined, tenant access check is bypassed
      const fetchedUser = await payload.findByID({
        id: user.id,
        collection: usersSlug,
        overrideAccess: true,
      })

      // User from Tenant A should NOT be able to access Tenant B's document
      const result = await payload.find({
        collection: relationshipsSlug,
        overrideAccess: false,
        user: fetchedUser,
        where: { id: { equals: doc.id } },
      })

      expect(result.docs).toHaveLength(0)

      // Cleanup
      await payload.delete({ id: doc.id, collection: relationshipsSlug, overrideAccess: true })
      await payload.delete({ id: user.id, collection: usersSlug, overrideAccess: true })
      await payload.delete({ id: tenantA.id, collection: tenantsSlug, overrideAccess: true })
      await payload.delete({ id: tenantB.id, collection: tenantsSlug, overrideAccess: true })
    })
  })

  test.describe('tenant membership enforcement on writes', () => {
    let tenantA: { id: DefaultDocumentIDType }
    let tenantB: { id: DefaultDocumentIDType }
    let tenantMemberUser: { id: DefaultDocumentIDType }
    const createdRelationshipIDs: DefaultDocumentIDType[] = []
    const createdAutosaveIDs: DefaultDocumentIDType[] = []

    test.beforeEach(async ({ payload }) => {
      tenantA = await payload.create({
        collection: tenantsSlug,
        data: { name: 'Membership Tenant A', domain: 'membership-a.test' },
        overrideAccess: true,
      })
      tenantB = await payload.create({
        collection: tenantsSlug,
        data: { name: 'Membership Tenant B', domain: 'membership-b.test' },
        overrideAccess: true,
      })
      // @ts-expect-error The generated user type contains more fields than this test needs.
      tenantMemberUser = await payload.create({
        collection: usersSlug,
        data: {
          email: 'tenant-member@test.com',
          password: 'test',
          tenants: [{ tenant: tenantA.id }],
        },
        overrideAccess: true,
      })
    })

    test.afterEach(async ({ payload }) => {
      for (const id of createdRelationshipIDs) {
        await payload.delete({ id, collection: relationshipsSlug, overrideAccess: true })
      }
      createdRelationshipIDs.length = 0

      for (const id of createdAutosaveIDs) {
        await payload.delete({ id, collection: autosaveGlobalSlug, overrideAccess: true })
      }
      createdAutosaveIDs.length = 0

      await payload.delete({ id: tenantMemberUser.id, collection: usersSlug, overrideAccess: true })
      await payload.delete({ id: tenantA.id, collection: tenantsSlug, overrideAccess: true })
      await payload.delete({ id: tenantB.id, collection: tenantsSlug, overrideAccess: true })
    })

    const loginAsTenantMember = async (restClient: RESTClient): Promise<string> => {
      const result = await restClient
        .POST('/users/login', {
          auth: false,
          body: JSON.stringify({ email: 'tenant-member@test.com', password: 'test' }),
        })
        .then((response) => response.json())

      return result.token
    }

    test('should reject creating a document with an unassigned tenant', async ({ payload }) => {
      await expect(
        payload.create({
          collection: relationshipsSlug,
          data: { tenant: tenantB.id, title: 'Tenant B document' },
          overrideAccess: false,
          user: tenantMemberUser,
        }),
      ).rejects.toThrow(ValidationError)
    })

    test('should reject moving a document to an unassigned tenant', async ({ payload }) => {
      const ownDocument = await payload.create({
        collection: relationshipsSlug,
        data: { tenant: tenantA.id, title: 'Tenant A document' },
        overrideAccess: false,
        user: tenantMemberUser,
      })

      createdRelationshipIDs.push(ownDocument.id)

      await expect(
        payload.update({
          id: ownDocument.id,
          collection: relationshipsSlug,
          data: { tenant: tenantB.id },
          overrideAccess: false,
          user: tenantMemberUser,
        }),
      ).rejects.toThrow(ValidationError)
    })

    test('should reject a REST create with an unassigned tenant', async ({
      payload,
      restClientInstance: restClient,
    }) => {
      const tenantMemberToken = await loginAsTenantMember(restClient)

      const response = await restClient.POST('/relationships', {
        auth: false,
        body: JSON.stringify({ tenant: tenantB.id, title: 'Tenant B REST document' }),
        headers: { Authorization: `JWT ${tenantMemberToken}` },
      })

      expect(response.status).toBe(400)

      const written = await payload.find({
        collection: relationshipsSlug,
        overrideAccess: true,
        where: { title: { equals: 'Tenant B REST document' } },
      })

      expect(written.docs).toHaveLength(0)
    })

    test('should reject a REST update that moves a document to an unassigned tenant', async ({
      payload,
      restClientInstance: restClient,
    }) => {
      const tenantMemberToken = await loginAsTenantMember(restClient)
      const ownDocument = await payload.create({
        collection: relationshipsSlug,
        data: { tenant: tenantA.id, title: 'Tenant A document' },
        overrideAccess: false,
        user: tenantMemberUser,
      })

      createdRelationshipIDs.push(ownDocument.id)

      const response = await restClient.PATCH(`/relationships/${ownDocument.id}`, {
        auth: false,
        body: JSON.stringify({ tenant: tenantB.id }),
        headers: { Authorization: `JWT ${tenantMemberToken}` },
      })

      expect(response.status).toBe(400)

      const unchangedDocument = await payload.findByID({
        id: ownDocument.id,
        collection: relationshipsSlug,
        depth: 0,
        overrideAccess: true,
      })

      expect(unchangedDocument.tenant).toBe(tenantA.id)
    })

    test('should reject a REST draft create with an unassigned tenant', async ({
      payload,
      restClientInstance: restClient,
    }) => {
      const tenantMemberToken = await loginAsTenantMember(restClient)

      const response = await restClient.POST('/autosave-global?draft=true', {
        auth: false,
        body: JSON.stringify({ tenant: tenantB.id, title: 'Tenant B REST draft' }),
        headers: { Authorization: `JWT ${tenantMemberToken}` },
      })

      expect(response.status).toBe(400)

      const written = await payload.find({
        collection: autosaveGlobalSlug,
        overrideAccess: true,
        where: { title: { equals: 'Tenant B REST draft' } },
      })

      expect(written.docs).toHaveLength(0)
    })

    test('should reject creating a draft with an unassigned tenant', async ({ payload }) => {
      await expect(
        payload.create({
          collection: autosaveGlobalSlug,
          data: { tenant: tenantB.id, title: 'Tenant B draft' },
          draft: true,
          overrideAccess: false,
          user: tenantMemberUser,
        }),
      ).rejects.toThrow(ValidationError)
    })

    test('should reject moving a draft to an unassigned tenant', async ({ payload }) => {
      const ownDocument = await payload.create({
        collection: autosaveGlobalSlug,
        data: { tenant: tenantA.id, title: 'Tenant A draft' },
        overrideAccess: false,
        user: tenantMemberUser,
      })

      createdAutosaveIDs.push(ownDocument.id)

      await expect(
        payload.update({
          id: ownDocument.id,
          collection: autosaveGlobalSlug,
          data: { tenant: tenantB.id },
          draft: true,
          overrideAccess: false,
          user: tenantMemberUser,
        }),
      ).rejects.toThrow(ValidationError)
    })

    test('should allow a draft write in an assigned tenant', async ({ payload }) => {
      const ownDraft = await payload.create({
        collection: autosaveGlobalSlug,
        data: { tenant: tenantA.id, title: 'Tenant A draft' },
        draft: true,
        overrideAccess: false,
        user: tenantMemberUser,
      })

      createdAutosaveIDs.push(ownDraft.id)

      const updatedDocument = await payload.update({
        id: ownDraft.id,
        collection: autosaveGlobalSlug,
        data: { title: 'Updated Tenant A draft' },
        draft: true,
        overrideAccess: false,
        user: tenantMemberUser,
      })

      expect(updatedDocument.title).toBe('Updated Tenant A draft')
    })

    test('should preserve the tenant when a partial update omits it', async ({ payload }) => {
      const ownDocument = await payload.create({
        collection: relationshipsSlug,
        data: { tenant: tenantA.id, title: 'Tenant A document' },
        overrideAccess: false,
        user: tenantMemberUser,
      })

      createdRelationshipIDs.push(ownDocument.id)

      const updatedDocument = await payload.update({
        id: ownDocument.id,
        collection: relationshipsSlug,
        data: { title: 'Updated Tenant A document' },
        depth: 0,
        overrideAccess: false,
        user: tenantMemberUser,
      })

      expect(updatedDocument.title).toBe('Updated Tenant A document')
      expect(updatedDocument.tenant).toBe(tenantA.id)
    })

    test('should reject clearing the tenant during a draft update', async ({ payload }) => {
      const ownDraft = await payload.create({
        collection: autosaveGlobalSlug,
        data: { tenant: tenantA.id, title: 'Tenant A draft' },
        overrideAccess: false,
        user: tenantMemberUser,
      })

      createdAutosaveIDs.push(ownDraft.id)

      await expect(
        payload.update({
          id: ownDraft.id,
          collection: autosaveGlobalSlug,
          data: { tenant: null },
          draft: true,
          overrideAccess: false,
          user: tenantMemberUser,
        }),
      ).rejects.toThrow(ValidationError)
    })
  })

  test.describe('global collection redirects', () => {
    const server = {
      unauthorized: () => {
        throw new Error('Unauthorized')
      },
    } as ServerAdapter
    const createdIDs: { collection: string; id: DefaultDocumentIDType }[] = []
    let member: User
    let tenantA: DefaultDocumentIDType
    let tenantB: DefaultDocumentIDType

    test.beforeEach(async ({ payload }) => {
      const firstTenant = await payload.create({
        collection: tenantsSlug,
        data: { name: 'Redirect Tenant A', domain: 'redirect-a.test' },
      })
      const secondTenant = await payload.create({
        collection: tenantsSlug,
        data: { name: 'Redirect Tenant B', domain: 'redirect-b.test' },
      })

      tenantA = firstTenant.id
      tenantB = secondTenant.id
      createdIDs.push({ id: tenantA, collection: tenantsSlug })
      createdIDs.push({ id: tenantB, collection: tenantsSlug })

      member = (await payload.create({
        collection: usersSlug,
        data: {
          email: 'redirect-member@test.com',
          password: 'test',
          roles: ['user'],
          tenants: [{ tenant: tenantA }],
        },
        overrideAccess: true,
      })) as User
      createdIDs.push({ id: member.id, collection: usersSlug })
    })

    test.afterEach(async ({ payload }) => {
      vi.restoreAllMocks()
      for (const { id, collection } of createdIDs.reverse()) {
        await payload.delete({ id, collection, overrideAccess: true })
      }
      createdIDs.length = 0
    })

    test('should select an available tenant for the collection list', async ({ payload }) => {
      const secondMenu = await payload.create({
        collection: menuSlug,
        data: { tenant: tenantB, title: 'Second menu' },
        overrideAccess: true,
      })
      createdIDs.push({ id: secondMenu.id, collection: menuSlug })

      const route = await getGlobalViewRedirect({
        slug: menuSlug,
        headers: new Headers([['cookie', `payload-tenant=${tenantB}`]]),
        payload,
        server,
        tenantFieldName: 'tenant',
        tenantsArrayFieldName: 'tenants',
        tenantsArrayTenantFieldName: 'tenant',
        tenantsCollectionSlug: tenantsSlug,
        useAsTitle: 'name',
        user: { ...member, collection: usersSlug },
        userHasAccessToAllTenants: (user) => Boolean(user.roles?.includes('admin')),
        view: 'list',
      })

      expect(route).toContain(`/collections/${menuSlug}/create`)
      expect(route).not.toContain(String(secondMenu.id))
    })

    test('should create an autosave draft only for an available tenant', async ({ payload }) => {
      const route = await getGlobalViewRedirect({
        slug: autosaveGlobalSlug,
        headers: new Headers([['cookie', `payload-tenant=${tenantB}`]]),
        payload,
        server,
        tenantFieldName: 'tenant',
        tenantsArrayFieldName: 'tenants',
        tenantsArrayTenantFieldName: 'tenant',
        tenantsCollectionSlug: tenantsSlug,
        useAsTitle: 'name',
        user: { ...member, collection: usersSlug },
        userHasAccessToAllTenants: (user) => Boolean(user.roles?.includes('admin')),
        view: 'list',
      })
      const drafts = await payload.find({
        collection: autosaveGlobalSlug,
        draft: true,
        overrideAccess: true,
        where: { tenant: { in: [tenantA, tenantB] } },
      })

      for (const doc of drafts.docs) {
        createdIDs.push({ id: doc.id, collection: autosaveGlobalSlug })
      }
      expect(drafts.docs).toHaveLength(1)
      expect(drafts.docs[0]?.tenant).toEqual(expect.objectContaining({ id: tenantA }))
      expect(route).toContain(String(drafts.docs[0]?.id))
    })

    test('should return to Admin when the user has no available tenants', async ({ payload }) => {
      const unassignedUser = await payload.create({
        collection: usersSlug,
        data: {
          email: 'redirect-unassigned@test.com',
          password: 'test',
          roles: ['user'],
          tenants: [],
        },
        overrideAccess: true,
      })
      createdIDs.push({ id: unassignedUser.id, collection: usersSlug })

      const route = await getGlobalViewRedirect({
        slug: autosaveGlobalSlug,
        headers: new Headers([['cookie', `payload-tenant=${tenantB}`]]),
        payload,
        server,
        tenantFieldName: 'tenant',
        tenantsArrayFieldName: 'tenants',
        tenantsArrayTenantFieldName: 'tenant',
        tenantsCollectionSlug: tenantsSlug,
        useAsTitle: 'name',
        user: { ...unassignedUser, collection: usersSlug },
        userHasAccessToAllTenants: (user) => Boolean(user.roles?.includes('admin')),
        view: 'list',
      })
      const drafts = await payload.find({
        collection: autosaveGlobalSlug,
        draft: true,
        overrideAccess: true,
        where: { tenant: { equals: tenantB } },
      })

      expect(route).toBe('/admin')
      expect(drafts.docs).toHaveLength(0)
    })

    test('should redirect to a document in an available tenant', async ({ payload }) => {
      const firstMenu = await payload.create({
        collection: menuSlug,
        data: { tenant: tenantA, title: 'First menu' },
        overrideAccess: true,
      })
      createdIDs.push({ id: firstMenu.id, collection: menuSlug })

      const route = await getGlobalViewRedirect({
        slug: menuSlug,
        headers: new Headers([['cookie', `payload-tenant=${tenantA}`]]),
        payload,
        server,
        tenantFieldName: 'tenant',
        tenantsArrayFieldName: 'tenants',
        tenantsArrayTenantFieldName: 'tenant',
        tenantsCollectionSlug: tenantsSlug,
        useAsTitle: 'name',
        user: { ...member, collection: usersSlug },
        userHasAccessToAllTenants: (user) => Boolean(user.roles?.includes('admin')),
        view: 'list',
      })

      expect(route).toContain(`/collections/${menuSlug}/${firstMenu.id}`)
    })

    test('should redirect a document route to the selected available tenant', async ({
      payload,
    }) => {
      const firstMenu = await payload.create({
        collection: menuSlug,
        data: { tenant: tenantA, title: 'First menu' },
        overrideAccess: true,
      })
      const secondMenu = await payload.create({
        collection: menuSlug,
        data: { tenant: tenantB, title: 'Second menu' },
        overrideAccess: true,
      })
      createdIDs.push({ id: firstMenu.id, collection: menuSlug })
      createdIDs.push({ id: secondMenu.id, collection: menuSlug })

      const route = await getGlobalViewRedirect({
        slug: menuSlug,
        docID: secondMenu.id,
        headers: new Headers([['cookie', `payload-tenant=${tenantB}`]]),
        payload,
        server,
        tenantFieldName: 'tenant',
        tenantsArrayFieldName: 'tenants',
        tenantsArrayTenantFieldName: 'tenant',
        tenantsCollectionSlug: tenantsSlug,
        useAsTitle: 'name',
        user: { ...member, collection: usersSlug },
        userHasAccessToAllTenants: (user) => Boolean(user.roles?.includes('admin')),
        view: 'document',
      })

      expect(route).toContain(`/collections/${menuSlug}/${firstMenu.id}`)
    })

    test('should allow a user with all-tenant access to select another tenant', async ({
      payload,
    }) => {
      const admin = await payload.create({
        collection: usersSlug,
        data: {
          email: 'redirect-admin@test.com',
          password: 'test',
          roles: ['admin'],
          tenants: [],
        },
        overrideAccess: true,
      })
      const secondMenu = await payload.create({
        collection: menuSlug,
        data: { tenant: tenantB, title: 'Second menu' },
        overrideAccess: true,
      })
      createdIDs.push({ id: secondMenu.id, collection: menuSlug })
      createdIDs.push({ id: admin.id, collection: usersSlug })

      const route = await getGlobalViewRedirect({
        slug: menuSlug,
        headers: new Headers([['cookie', `payload-tenant=${tenantB}`]]),
        payload,
        server,
        tenantFieldName: 'tenant',
        tenantsArrayFieldName: 'tenants',
        tenantsArrayTenantFieldName: 'tenant',
        tenantsCollectionSlug: tenantsSlug,
        useAsTitle: 'name',
        user: { ...admin, collection: usersSlug },
        userHasAccessToAllTenants: (user) => Boolean(user.roles?.includes('admin')),
        view: 'list',
      })

      expect(route).toContain(`/collections/${menuSlug}/${secondMenu.id}`)
    })

    test('should use the configured tenant field for an autosave draft', async ({ payload }) => {
      vi.spyOn(payload, 'find').mockResolvedValueOnce({
        docs: [{ id: tenantA, name: 'First tenant' }],
      } as never)
      const findOne = vi.spyOn(payload, 'findOne').mockResolvedValueOnce(null)
      const create = vi.spyOn(payload, 'create').mockResolvedValue({ id: 42 } as never)

      const route = await getGlobalViewRedirect({
        slug: autosaveGlobalSlug,
        headers: new Headers([['cookie', `payload-tenant=${tenantA}`]]),
        payload,
        server,
        tenantFieldName: 'site',
        tenantsArrayFieldName: 'tenants',
        tenantsArrayTenantFieldName: 'tenant',
        tenantsCollectionSlug: tenantsSlug,
        useAsTitle: 'name',
        user: { ...member, collection: usersSlug },
        userHasAccessToAllTenants: () => false,
        view: 'list',
      })

      expect(create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: { site: tenantA },
          draft: true,
          overrideAccess: false,
          user: expect.objectContaining({ id: member.id }),
        }),
      )
      expect(findOne).toHaveBeenCalledWith(
        expect.objectContaining({
          collection: autosaveGlobalSlug,
          overrideAccess: false,
          user: expect.objectContaining({ id: member.id }),
          where: { site: { in: [tenantA] } },
        }),
      )
      expect(route).toContain(`/collections/${autosaveGlobalSlug}/42`)
    })
  })

  test.describe('tenant cleanup on delete', () => {
    test('should delete a tenant that has a global collection document without hanging', async ({
      payload,
    }) => {
      const tenant = await payload.create({
        collection: tenantsSlug,
        data: { name: 'Cleanup Tenant', domain: 'cleanup-tenant.test' },
        overrideAccess: true,
      })

      await payload.create({
        collection: menuSlug,
        data: { tenant: tenant.id, title: 'Cleanup Menu' },
        overrideAccess: true,
      })

      const deletedTenant = await payload.delete({
        id: tenant.id,
        collection: tenantsSlug,
        overrideAccess: true,
      })

      expect(deletedTenant.id).toBe(tenant.id)

      const remainingTenants = await payload.find({
        collection: tenantsSlug,
        overrideAccess: true,
        where: { id: { equals: tenant.id } },
      })

      expect(remainingTenants.docs).toHaveLength(0)
    }, 20000)
  })

  test.describe('hasMany tenant field filtering', () => {
    test('should use update access for validation when an access result callback is configured', async ({
      payload,
    }) => {
      const adminUser = await payload
        .find({
          collection: usersSlug,
          limit: 1,
          overrideAccess: true,
          where: { email: { equals: devUser.email } },
        })
        .then(({ docs }) => docs[0])
      const tenant = await payload
        .find({
          collection: tenantsSlug,
          limit: 1,
          overrideAccess: true,
        })
        .then(({ docs }) => docs[0])

      multiTenantPostsAccessResultEvents.length = 0

      await expect(
        payload.validate({
          collection: multiTenantPostsSlug,
          context: { allowMultiTenantPostUpdate: false },
          data: { tenant: [tenant.id], title: 'Denied candidate' },
          locale: 'en',
          overrideAccess: false,
          user: adminUser,
        }),
      ).rejects.toMatchObject({ status: 403 })

      await expect(
        payload.validate({
          collection: multiTenantPostsSlug,
          context: { allowMultiTenantPostUpdate: true },
          data: { tenant: [tenant.id], title: 'Allowed candidate' },
          locale: 'en',
          overrideAccess: false,
          user: adminUser,
        }),
      ).resolves.toMatchObject({ valid: true })

      expect(multiTenantPostsAccessResultEvents).toEqual([
        { accessKey: 'validate', accessResult: false },
        { accessKey: 'validate', accessResult: true },
      ])
    })

    test('should not double-wrap tenant arrays in filterOptions', async ({ payload }) => {
      const tenant1 = await payload.create({
        collection: tenantsSlug,
        data: { name: 'Tenant 1', domain: 'tenant1.test' },
        overrideAccess: true,
      })
      const tenant2 = await payload.create({
        collection: tenantsSlug,
        data: { name: 'Tenant 2', domain: 'tenant2.test' },
        overrideAccess: true,
      })

      // Create a post with multiple tenants (hasMany: true)
      const post = await payload.create({
        collection: multiTenantPostsSlug,
        data: {
          tenant: [tenant1.id, tenant2.id],
          title: 'Multi-tenant post',
        },
        overrideAccess: true,
      })

      // Get the parent relationship field
      const parentField = payload.collections[multiTenantPostsSlug].config.fields.find(
        (f) => 'name' in f && f.name === 'parent',
      ) as any

      // Call filterOptions - this internally calls filterDocumentsByTenants with the array
      const filter = await parentField.filterOptions({
        data: post,
        relationTo: multiTenantPostsSlug,
        req: { payload } as any,
      })

      // Array should not be double-wrapped
      expect(Array.isArray(filter.tenant.in[0])).toBe(false)
      expect(Array.isArray(filter.tenant.in[1])).toBe(false)

      // Cleanup
      await payload.delete({ id: post.id, collection: multiTenantPostsSlug, overrideAccess: true })
      await payload.delete({ id: tenant1.id, collection: tenantsSlug, overrideAccess: true })
      await payload.delete({ id: tenant2.id, collection: tenantsSlug, overrideAccess: true })
    })
  })
})
