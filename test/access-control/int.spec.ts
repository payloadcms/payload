import type { DefaultNodeTypes, SerializedBlockNode } from '@payloadcms/richtext-lexical'
import type {
  CollectionPermission,
  CollectionSlug,
  DataFromCollectionSlug,
  Payload,
  PayloadRequest,
  RequiredDataFromCollectionSlug,
} from 'payload'

import { buildEditorState } from '@payloadcms/richtext-lexical'
import path from 'path'
import {
  AuthenticationError,
  createLocalReq,
  docAccessOperation,
  Forbidden,
  QueryError,
} from 'payload'
import { getEntityPermissions, sanitizePermissions } from 'payload/internal'
import { getFieldPermissions } from 'payload/shared'
import { fileURLToPath } from 'url'
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  vitest,
  it as vitestIt,
} from 'vitest'

import type { NextRESTClient } from '../__helpers/shared/NextRESTClient.js'
import type { DatabaseAdapterType } from '../generateDatabaseAdapter.js'
import type {
  FullyRestricted,
  PayloadLockedDocument,
  Post,
  PublicUser,
  User,
} from './payload-types.js'

import { it } from '../__helpers/int/vitest.js'
import { initPayloadInt } from '../__helpers/shared/initPayloadInt.js'
import { mongooseList } from '../__helpers/shared/isMongoose.js'
import { devUser } from '../credentials.js'
import { requestHeaders } from './getConfig.js'
import {
  accessRelationChildSlug,
  accessRelationParentSlug,
  asyncParentSlug,
  authSlug,
  blocksFieldAccessSlug,
  createNotUpdateCollectionSlug,
  docLevelAccessSlug,
  firstArrayText,
  fullyRestrictedSlug,
  hiddenAccessCountSlug,
  hiddenAccessSlug,
  hiddenFieldsSlug,
  hooksSlug,
  ownedDocumentsSlug,
  ownerOnlyTextPrefix,
  postReferencesSlug,
  publicUserEmail,
  publicUsersSlug,
  relyOnRequestHeadersSlug,
  restrictedVersionsSlug,
  secondArrayText,
  selfReferentialSlug,
  siblingDataSlug,
  slug,
  unrestrictedSlug,
  userRestrictedCollectionSlug,
} from './shared.js'

let payload: Payload
let restClient: NextRESTClient
const filename = fileURLToPath(import.meta.url)
const dirname = path.dirname(filename)
const canQueryDraftJoins = (adapterType: DatabaseAdapterType): boolean =>
  !mongooseList.includes(adapterType) &&
  adapterType !== 'content-api' &&
  !adapterType.includes('uuid')

describe('Access Control', () => {
  let post1: Post
  let restricted: FullyRestricted

  beforeAll(async () => {
    ;({ payload, restClient } = await initPayloadInt(dirname))
  })

  beforeEach(async () => {
    post1 = await payload.create({
      collection: slug,
      data: {},
    })

    restricted = await payload.create({
      collection: fullyRestrictedSlug,
      data: { name: 'restricted' },
    })
  })

  afterAll(async () => {
    await payload.destroy()
  })

  describe('Fields', () => {
    describe('fallback values', () => {
      const createdIDs: (number | string)[] = []

      afterEach(async () => {
        for (const id of createdIDs) {
          await payload.delete({ id, collection: blocksFieldAccessSlug, overrideAccess: true })
        }
        createdIDs.length = 0
      })

      it('should allow nested field updates when sibling access permits them', async () => {
        const doc = await payload.create({
          collection: blocksFieldAccessSlug,
          data: {
            rows: [{ children: [{ allowCodeChanges: true, code: 'stored' }] }],
            title: 'original',
          },
        })

        const row = doc.rows![0]!

        createdIDs.push(doc.id)

        await payload.update({
          id: doc.id,
          collection: blocksFieldAccessSlug,
          data: {
            rows: [
              {
                id: row.id,
                children: [{ id: row.children![0]!.id, allowCodeChanges: true, code: 'changed' }],
              },
            ],
          },
          overrideAccess: false,
        })

        const stored = await payload.findByID({
          id: doc.id,
          collection: blocksFieldAccessSlug,
        })

        expect(stored.rows?.[0]?.children?.[0]?.code).toBe('changed')
      })

      for (const draft of [false, true]) {
        const operation = draft ? 'draft save' : 'published update'

        it(`should preserve omitted protected nested fields after a ${operation}`, async () => {
          const doc = await payload.create({
            collection: blocksFieldAccessSlug,
            data: {
              _status: draft ? 'draft' : 'published',
              rows: [{ children: [{ code: 'stored' }] }],
              title: 'original',
            },
            draft,
          })

          createdIDs.push(doc.id)

          await payload.update({
            id: doc.id,
            collection: blocksFieldAccessSlug,
            data: { title: 'updated' },
            draft,
            overrideAccess: false,
          })

          const stored = await payload.findByID({
            id: doc.id,
            collection: blocksFieldAccessSlug,
            draft,
          })

          expect(stored.rows?.[0]?.children?.[0]?.code).toBe('stored')
        })

        it(`should reject changes to protected nested fields during a ${operation}`, async () => {
          const doc = await payload.create({
            collection: blocksFieldAccessSlug,
            data: {
              _status: draft ? 'draft' : 'published',
              rows: [{ children: [{ code: 'stored' }] }],
              title: 'original',
            },
            draft,
          })

          const row = doc.rows![0]!

          createdIDs.push(doc.id)

          await payload.update({
            id: doc.id,
            collection: blocksFieldAccessSlug,
            data: {
              rows: [{ id: row.id, children: [{ id: row.children![0]!.id, code: 'changed' }] }],
            },
            draft,
            overrideAccess: false,
          })

          const stored = await payload.findByID({
            id: doc.id,
            collection: blocksFieldAccessSlug,
            draft,
          })

          expect(stored.rows?.[0]?.children?.[0]?.code).toBe('stored')
        })
      }

      it('should not use values stored under a different block type as protected field fallbacks', async () => {
        const doc = await payload.create({
          collection: blocksFieldAccessSlug,
          data: {
            blockTypeRows: [{ blockType: 'lockedValueBlock', value: 'stored' }],
            title: 'original',
          },
        })

        const rowID = doc.blockTypeRows![0]!.id

        createdIDs.push(doc.id)

        await payload.update({
          id: doc.id,
          collection: blocksFieldAccessSlug,
          data: { blockTypeRows: [{ id: rowID, blockType: 'openValueBlock', value: 'changed' }] },
          overrideAccess: false,
        })

        await payload.update({
          id: doc.id,
          collection: blocksFieldAccessSlug,
          data: { blockTypeRows: [{ id: rowID, blockType: 'lockedValueBlock' }] },
          overrideAccess: false,
        })

        const stored = await payload.findByID({
          id: doc.id,
          collection: blocksFieldAccessSlug,
        })

        expect(stored.blockTypeRows?.[0]?.blockType).toBe('lockedValueBlock')
        expect(stored.blockTypeRows?.[0]?.value ?? null).toBeNull()
      })

      it('should keep stored protected values when an array row field named blockType changes', async () => {
        const doc = await payload.create({
          collection: blocksFieldAccessSlug,
          data: {
            arrayRowsWithBlockType: [{ blockType: 'first', value: 'stored' }],
            title: 'original',
          },
        })

        const rowID = doc.arrayRowsWithBlockType![0]!.id

        createdIDs.push(doc.id)

        await payload.update({
          id: doc.id,
          collection: blocksFieldAccessSlug,
          data: { arrayRowsWithBlockType: [{ id: rowID, blockType: 'second' }] },
          overrideAccess: false,
        })

        const stored = await payload.findByID({
          id: doc.id,
          collection: blocksFieldAccessSlug,
        })

        expect(stored.arrayRowsWithBlockType?.[0]).toMatchObject({
          blockType: 'second',
          value: 'stored',
        })
      })
    })

    describe('block query access', () => {
      it('should reuse block permissions with matching inherited access', async () => {
        let evaluations = 0
        const block = {
          slug: 'shared',
          fields: [
            {
              name: 'title',
              type: 'text',
              access: {
                read: () => {
                  evaluations++
                  return true
                },
              },
            },
            { name: 'private', type: 'text', access: { read: () => false } },
          ],
        }
        const entity = payload.collections[blocksFieldAccessSlug].config
        const req = await createLocalReq({}, payload)
        const permissions = await getEntityPermissions({
          blockReferencesPermissions: {},
          entity: {
            ...entity,
            fields: [
              { name: 'first', type: 'blocks', blocks: [block] },
              { name: 'second', type: 'blocks', blocks: [block] },
            ] as unknown as typeof entity.fields,
          },
          entityType: 'collection',
          fetchData: false,
          operations: ['read'],
          req,
        })

        expect(permissions.fields.first?.blocks?.shared?.fields.title?.read?.permission).toBe(true)
        expect(permissions.fields.second?.blocks?.shared?.fields.title?.read?.permission).toBe(true)
        expect(evaluations).toBe(1)
        expect(permissions.fields.first?.blocks?.shared).toBe(
          permissions.fields.second?.blocks?.shared,
        )
        const sanitized = sanitizePermissions({ collections: { [entity.slug]: permissions } })
        expect(sanitized.collections[entity.slug].fields.first).not.toBe(true)
        expect(sanitized.collections[entity.slug].fields.second).not.toBe(true)
        expect(sanitized.collections[entity.slug].fields.second).toEqual(
          sanitized.collections[entity.slug].fields.first,
        )
      })

      it('should reuse block permissions nested in different blocks', async () => {
        let evaluations = 0
        const leaf = {
          slug: 'leaf',
          fields: [
            {
              name: 'title',
              type: 'text',
              access: {
                read: () => {
                  evaluations++
                  return true
                },
              },
            },
            { name: 'private', type: 'text', access: { read: () => false } },
          ],
        }
        const makeParent = (slug: string) => ({
          slug,
          fields: [{ name: 'children', type: 'blocks', blocks: [leaf] }],
        })
        const entity = payload.collections[blocksFieldAccessSlug].config
        const req = await createLocalReq({}, payload)
        const permissions = await getEntityPermissions({
          blockReferencesPermissions: {},
          entity: {
            ...entity,
            fields: [
              {
                name: 'layout',
                type: 'blocks',
                blocks: [makeParent('first'), makeParent('second')],
              },
            ] as unknown as typeof entity.fields,
          },
          entityType: 'collection',
          fetchData: false,
          operations: ['read'],
          req,
        })

        const { first, second } = permissions.fields.layout!.blocks!
        expect(evaluations).toBe(1)
        expect(first?.fields.children?.blocks?.leaf).toBe(second?.fields.children?.blocks?.leaf)

        const sanitized = JSON.parse(
          JSON.stringify(sanitizePermissions({ collections: { [entity.slug]: permissions } })),
        )
        const { blocks } = sanitized.collections[entity.slug].fields.layout
        // `private` is denied, so the leaf must not collapse to full access in either parent.
        const expectedLeaf = { fields: { title: true }, read: true }
        expect(blocks.first.fields.children.blocks.leaf).toEqual(expectedLeaf)
        expect(blocks.second.fields.children.blocks.leaf).toEqual(expectedLeaf)
      })

      it('should keep repeated block permissions finite and scoped to each parent', async () => {
        const makeBlock = (slug: string, next: string) => {
          const fields = [
            { name: 'label', type: 'text' },
            { name: 'children', type: 'blocks', blockReferences: [next], blocks: [] },
          ]

          return { slug, fields, flattenedFields: fields }
        }

        const self = makeBlock('self', 'self')
        const first = makeBlock('first', 'second')
        const second = makeBlock('second', 'first')
        const req = await createLocalReq({}, payload)
        const cyclicReq = {
          ...req,
          payload: Object.assign(Object.create(req.payload), {
            blocks: { ...req.payload.blocks, first, second, self },
          }),
        }
        const fields = [
          {
            name: 'restricted',
            type: 'blocks',
            access: { read: () => Promise.resolve(false) },
            blockReferences: ['self'],
            blocks: [],
          },
          {
            name: 'allowed',
            type: 'blocks',
            access: { read: () => Promise.resolve(true) },
            blockReferences: ['self'],
            blocks: [],
          },
          {
            name: 'paired',
            type: 'blocks',
            access: { read: () => Promise.resolve(true) },
            blockReferences: ['first'],
            blocks: [],
          },
        ]
        const collection = payload.collections[blocksFieldAccessSlug].config
        const permissions = await getEntityPermissions({
          blockReferencesPermissions: {},
          entity: { ...collection, fields: fields as unknown as typeof collection.fields },
          entityType: 'collection',
          fetchData: false,
          operations: ['read'],
          req: cyclicReq,
        })

        expect(permissions.fields.restricted?.blocks?.self?.fields.label?.read?.permission).toBe(
          false,
        )
        expect(permissions.fields.allowed?.blocks?.self?.fields.label?.read?.permission).toBe(true)
        expect(
          permissions.fields.allowed?.blocks?.self?.fields.children?.blocks?.self?.read,
        ).toEqual({ permission: false })
        expect(() => JSON.stringify(permissions)).not.toThrow()

        const originalFields = collection.fields
        const originalFlattenedFields = collection.flattenedFields
        const originalBlocks = payload.blocks
        collection.fields = fields as unknown as typeof collection.fields
        collection.flattenedFields = fields as unknown as typeof collection.flattenedFields
        payload.blocks = cyclicReq.payload.blocks
        try {
          await expect(
            payload.find({
              collection: blocksFieldAccessSlug,
              overrideAccess: false,
              where: { 'allowed.children.label': { equals: 'example' } },
            }),
          ).rejects.toThrow(QueryError)
          await expect(
            payload.find({
              collection: blocksFieldAccessSlug,
              overrideAccess: false,
              where: { 'paired.children.children.label': { equals: 'example' } },
            }),
          ).rejects.toThrow(QueryError)
        } finally {
          collection.fields = originalFields
          collection.flattenedFields = originalFlattenedFields
          payload.blocks = originalBlocks
        }

        const serialized = JSON.stringify(
          sanitizePermissions({
            canAccessAdmin: false,
            collections: { cyclic: permissions },
          }),
        )
        expect(serialized).not.toContain('payload.recursive-block-boundary')
        const sanitized = JSON.parse(serialized)
        expect(sanitized.collections.cyclic.fields.allowed.read).toBe(true)
        const repeatedSelf =
          sanitized.collections.cyclic.fields.allowed.blocks.self.fields.children.blocks.self
        expect(repeatedSelf).toEqual({ fields: {} })
        expect(
          sanitized.collections.cyclic.fields.paired.blocks.first.fields.children.blocks.second
            .fields.children.blocks.first,
        ).toEqual({ fields: {} })
        expect(
          getFieldPermissions({
            field: { name: 'label', type: 'text' },
            operation: 'update',
            parentName: 'children',
            permissions: repeatedSelf.fields,
          }),
        ).toMatchObject({ operation: false, read: false })
        expect(sanitizePermissions(sanitized)).toEqual(sanitized)
      })

      it('should reject constrained block children and allow readable siblings', async () => {
        await expect(
          payload.find({
            collection: blocksFieldAccessSlug,
            overrideAccess: false,
            where: { 'editableBlocks.privateTitle': { equals: 'example' } },
          }),
        ).rejects.toThrow(QueryError)

        await expect(
          payload.find({
            collection: blocksFieldAccessSlug,
            overrideAccess: false,
            where: { 'editableBlocks.title': { equals: 'Editable Block' } },
          }),
        ).rejects.toThrow(QueryError)

        await expect(
          payload.find({
            collection: blocksFieldAccessSlug,
            overrideAccess: false,
            where: { 'editableBlocks.content': { equals: 'example' } },
          }),
        ).resolves.toHaveProperty('docs')

        await expect(
          payload.find({
            collection: blocksFieldAccessSlug,
            overrideAccess: true,
            where: { 'editableBlocks.privateTitle': { equals: 'example' } },
          }),
        ).resolves.toHaveProperty('docs')
      })

      it('should apply referenced block child access to queries', async () => {
        await expect(
          payload.find({
            collection: blocksFieldAccessSlug,
            overrideAccess: false,
            where: { 'editableBlockRefs.privateTitle': { equals: 'example' } },
          }),
        ).rejects.toThrow(QueryError)

        await expect(
          payload.find({
            collection: blocksFieldAccessSlug,
            overrideAccess: false,
            where: { 'editableBlockRefs.title': { equals: 'Editable Block Reference' } },
          }),
        ).resolves.toHaveProperty('docs')
      })

      it('should reject constrained block queries before count reads data', async () => {
        const adapterCount = vitest.spyOn(payload.db, 'count')

        try {
          await expect(
            payload.count({
              collection: blocksFieldAccessSlug,
              overrideAccess: false,
              where: { 'editableBlocks.privateTitle': { equals: 'example' } },
            }),
          ).rejects.toThrow(QueryError)
          expect(adapterCount).not.toHaveBeenCalled()

          await expect(
            payload.count({
              collection: blocksFieldAccessSlug,
              overrideAccess: false,
              where: { 'editableBlocks.content': { equals: 'example' } },
            }),
          ).resolves.toHaveProperty('totalDocs')
          expect(adapterCount).toHaveBeenCalledOnce()
        } finally {
          adapterCount.mockRestore()
        }
      })
    })

    it('should not affect hidden fields when patching data', async () => {
      const doc = await payload.create({
        collection: hiddenFieldsSlug,
        data: {
          partiallyHiddenArray: [
            {
              name: 'public_name',
              value: 'private_value',
            },
          ],
          partiallyHiddenGroup: {
            name: 'public_name',
            value: 'private_value',
          },
        },
      })

      await payload.update({
        id: doc.id,
        collection: hiddenFieldsSlug,
        data: {
          title: 'Doc Title',
        },
      })

      const updatedDoc = await payload.findByID({
        id: doc.id,
        collection: hiddenFieldsSlug,
        showHiddenFields: true,
      })

      expect(updatedDoc.partiallyHiddenGroup.value).toStrictEqual('private_value')
      expect(updatedDoc.partiallyHiddenArray[0].value).toStrictEqual('private_value')
    })

    it('should not affect hidden fields when patching data - update many', async () => {
      const docsMany = await payload.create({
        collection: hiddenFieldsSlug,
        data: {
          partiallyHiddenArray: [
            {
              name: 'public_name',
              value: 'private_value',
            },
          ],
          partiallyHiddenGroup: {
            name: 'public_name',
            value: 'private_value',
          },
        },
      })

      await payload.update({
        collection: hiddenFieldsSlug,
        data: {
          title: 'Doc Title',
        },
        where: {
          id: { equals: docsMany.id },
        },
      })

      const updatedMany = await payload.findByID({
        id: docsMany.id,
        collection: hiddenFieldsSlug,
        showHiddenFields: true,
      })

      expect(updatedMany.partiallyHiddenGroup.value).toStrictEqual('private_value')
      expect(updatedMany.partiallyHiddenArray[0].value).toStrictEqual('private_value')
    })

    it('should be able to restrict access based upon siblingData', async () => {
      const { id } = await payload.create({
        collection: siblingDataSlug,
        data: {
          array: [
            {
              allowPublicReadability: true,
              text: firstArrayText,
            },
            {
              allowPublicReadability: false,
              text: secondArrayText,
            },
          ],
        },
      })

      const doc = await payload.findByID({
        id,
        collection: siblingDataSlug,
        overrideAccess: false,
      })

      expect(doc.array?.[0].text).toBe(firstArrayText)
      // Should respect PublicReadabilityAccess function and not be sent
      expect(doc.array?.[1].text).toBeUndefined()

      // Retrieve with default of overriding access
      const docOverride = await payload.findByID({
        id,
        collection: siblingDataSlug,
      })

      expect(docOverride.array?.[0].text).toBe(firstArrayText)
      expect(docOverride.array?.[1].text).toBe(secondArrayText)
    })

    it('should use fallback value when trying to update a field without permission', async () => {
      const doc = await payload.create({
        collection: hooksSlug,
        data: {
          cannotMutateRequired: 'original',
        },
      })

      const updatedDoc = await payload.update({
        id: doc.id,
        collection: hooksSlug,
        data: {
          cannotMutateRequired: 'new',
          canMutate: 'canMutate',
        },
        overrideAccess: false,
      })

      expect(updatedDoc.cannotMutateRequired).toBe('original')
    })

    it('should use fallback value when required data is missing', async () => {
      const doc = await payload.create({
        collection: hooksSlug,
        data: {
          cannotMutateRequired: 'original',
        },
      })

      const updatedDoc = await payload.update({
        id: doc.id,
        collection: hooksSlug,
        data: {
          canMutate: 'canMutate',
        },
        overrideAccess: false,
      })

      // should fallback to original data and not throw validation error
      expect(updatedDoc.cannotMutateRequired).toBe('original')
    })

    it('should pass fallback value through to beforeChange hook when access returns false', async () => {
      const doc = await payload.create({
        collection: hooksSlug,
        data: {
          cannotMutateNotRequired: 'cannotMutateNotRequired',
          cannotMutateRequired: 'cannotMutateRequired',
        },
      })

      const updatedDoc = await payload.update({
        id: doc.id,
        collection: hooksSlug,
        data: {
          cannotMutateNotRequired: 'updated',
        },
        overrideAccess: false,
      })

      // should fallback to original data and not throw validation error
      expect(updatedDoc.cannotMutateRequired).toBe('cannotMutateRequired')
      expect(updatedDoc.cannotMutateNotRequired).toBe('cannotMutateNotRequired')
    })

    describe('Password update access', () => {
      const createdAuthIDs: string[] = []

      afterEach(async () => {
        for (const id of createdAuthIDs) {
          await payload.delete({ id, collection: authSlug })
        }
        createdAuthIDs.length = 0
      })

      it('should allow a user to update their own password based on the document id', async () => {
        const originalPassword = 'OriginalPassword123!'
        const replacementPassword = 'ReplacementPassword123!'

        const account = await payload.create({
          collection: authSlug,
          data: {
            _verified: true,
            email: 'password-owner@example.com',
            password: originalPassword,
            roles: ['user'],
          },
        })

        createdAuthIDs.push(account.id)

        await payload.update({
          id: account.id,
          collection: authSlug,
          data: {
            password: replacementPassword,
          },
          overrideAccess: false,
          user: { ...account, collection: authSlug },
        })

        await expect(
          payload.login({
            collection: authSlug,
            data: {
              email: account.email,
              password: replacementPassword,
            },
          }),
        ).resolves.toMatchObject({ user: { id: account.id } })

        await expect(
          payload.login({
            collection: authSlug,
            data: {
              email: account.email,
              password: originalPassword,
            },
          }),
        ).rejects.toThrow(AuthenticationError)
      })

      it('should pass the document id to password field update access', async () => {
        const account = await payload.create({
          collection: authSlug,
          data: {
            _verified: true,
            email: 'password-permissions@example.com',
            password: 'OriginalPassword123!',
            roles: ['user'],
          },
        })

        createdAuthIDs.push(account.id)

        const req = await createLocalReq({ user: { ...account, collection: authSlug } }, payload)
        const permissions = await docAccessOperation({
          id: account.id,
          collection: payload.collections[authSlug],
          req,
        })

        expect(permissions.fields?.password).toBe(true)
      })

      it('should preserve credentials when password update access is denied', async () => {
        const originalPassword = 'OriginalPassword123!'
        const replacementPassword = 'ReplacementPassword123!'

        const caller = await payload.create({
          collection: authSlug,
          data: {
            _verified: true,
            email: 'credential-editor@example.com',
            password: 'CallerPassword123!',
            roles: ['user'],
          },
        })

        createdAuthIDs.push(caller.id)

        const account = await payload.create({
          collection: authSlug,
          data: {
            _verified: true,
            email: 'credential-owner@example.com',
            password: originalPassword,
            roles: ['user'],
          },
        })

        createdAuthIDs.push(account.id)

        const credentialsBefore = await payload.findByID({
          id: account.id,
          collection: authSlug,
          showHiddenFields: true,
        })

        await payload.update({
          id: account.id,
          collection: authSlug,
          data: {
            password: replacementPassword,
          },
          overrideAccess: false,
          user: caller,
        })

        const credentialsAfter = await payload.findByID({
          id: account.id,
          collection: authSlug,
          showHiddenFields: true,
        })

        expect({ hash: credentialsAfter.hash, salt: credentialsAfter.salt }).toStrictEqual({
          hash: credentialsBefore.hash,
          salt: credentialsBefore.salt,
        })

        const authenticated = await payload.login({
          collection: authSlug,
          data: {
            email: account.email,
            password: originalPassword,
          },
        })

        expect(authenticated.user.id).toBe(account.id)
        await expect(
          payload.login({
            collection: authSlug,
            data: {
              email: account.email,
              password: replacementPassword,
            },
          }),
        ).rejects.toThrow(AuthenticationError)
      })
    })

    it('should not return default values for hidden fields with values', async () => {
      const doc = await payload.create({
        collection: hiddenFieldsSlug,
        data: {
          title: 'Test Title',
        },
        showHiddenFields: true,
      })

      expect(doc.hiddenWithDefault).toBe('default value')

      const findDoc2 = await payload.findByID({
        id: doc.id,
        collection: hiddenFieldsSlug,
        overrideAccess: false,
      })

      expect(findDoc2.hiddenWithDefault).toBeUndefined()
    })
  })

  describe('Duplication', () => {
    const createdAuthCollectionIDs: string[] = []
    const createdOwnedDocumentIDs: (number | string)[] = []
    const createdPostIDs: (number | string)[] = []
    const createdPublicUserIDs: string[] = []
    const createdSiblingDataIDs: (number | string)[] = []
    const createdUserIDs: (number | string)[] = []

    afterEach(async () => {
      for (const id of createdAuthCollectionIDs) {
        await payload.delete({ id, collection: authSlug })
      }
      createdAuthCollectionIDs.length = 0

      for (const id of createdOwnedDocumentIDs) {
        await payload.delete({ id, collection: ownedDocumentsSlug })
      }
      createdOwnedDocumentIDs.length = 0

      for (const id of createdPostIDs) {
        await payload.delete({ id, collection: slug })
      }
      createdPostIDs.length = 0

      for (const id of createdPublicUserIDs) {
        await payload.delete({ id, collection: publicUsersSlug })
      }
      createdPublicUserIDs.length = 0

      for (const id of createdSiblingDataIDs) {
        await payload.delete({ id, collection: siblingDataSlug })
      }
      createdSiblingDataIDs.length = 0

      for (const id of createdUserIDs) {
        await payload.delete({ id, collection: 'users' })
      }
      createdUserIDs.length = 0
    })

    it('should reject REST duplication when disableDuplicate is true', async () => {
      const hasDuplicateEndpoint = payload.collections[publicUsersSlug].config.endpoints.some(
        ({ method, path }) => method === 'post' && path === '/:id/duplicate',
      )

      expect.soft(hasDuplicateEndpoint).toBe(false)

      const sourceResult = await payload.find({
        collection: publicUsersSlug,
        limit: 1,
        where: {
          email: {
            equals: publicUserEmail,
          },
        },
      })
      const attackerEmail = 'duplicate-disabled@payloadcms.com'

      const response = await restClient.POST(
        `/${publicUsersSlug}/${sourceResult.docs[0]!.id}/duplicate`,
        {
          auth: false,
          body: JSON.stringify({
            email: attackerEmail,
            password: 'test-password',
          }),
        },
      )
      const attackerResult = await payload.find({
        collection: publicUsersSlug,
        where: {
          email: {
            equals: attackerEmail,
          },
        },
      })

      createdPublicUserIDs.push(...attackerResult.docs.map(({ id }) => id))

      expect.soft(response.status).toBeGreaterThanOrEqual(400)
      expect(attackerResult.totalDocs).toBe(0)
    })

    it('should reject create with duplicateFromID when disableDuplicate is true', async () => {
      const sourceResult = await payload.find({
        collection: publicUsersSlug,
        limit: 1,
        where: {
          email: {
            equals: publicUserEmail,
          },
        },
      })
      const attackerEmail = 'duplicate-direct-disabled@payloadcms.com'

      await expect(
        payload.create({
          collection: publicUsersSlug,
          data: {
            email: attackerEmail,
            password: 'test-password',
          },
          duplicateFromID: sourceResult.docs[0]!.id,
          overrideAccess: false,
        }),
      ).rejects.toThrow(`The collection with slug ${publicUsersSlug} cannot be duplicated.`)

      const attackerResult = await payload.find({
        collection: publicUsersSlug,
        where: {
          email: {
            equals: attackerEmail,
          },
        },
      })

      createdPublicUserIDs.push(...attackerResult.docs.map(({ id }) => id))

      expect(attackerResult.totalDocs).toBe(0)
    })

    it('should not copy fields denied by create access when duplicating', async () => {
      const source = await payload.create({
        collection: authSlug,
        data: {
          _verified: true,
          email: 'duplicate-source@payloadcms.com',
          password: 'test-password',
          roles: ['admin'],
        },
      })
      const attackerEmail = 'duplicate-attacker@payloadcms.com'

      createdAuthCollectionIDs.push(source.id)

      const sourceResponse = await restClient.GET(`/${authSlug}/${source.id}`, {
        auth: false,
      })
      const publicSource = await sourceResponse.json()

      expect.soft(sourceResponse.status).toBe(200)
      expect.soft(publicSource.roles).toBeUndefined()

      const response = await restClient.POST(`/${authSlug}/${source.id}/duplicate`, {
        auth: false,
        body: JSON.stringify({
          email: attackerEmail,
          password: 'test-password',
        }),
      })
      const { doc } = await response.json()

      createdAuthCollectionIDs.push(doc.id)

      const duplicated = await payload.findByID({
        id: doc.id,
        collection: authSlug,
        showHiddenFields: true,
      })

      expect.soft(response.status).toBe(200)
      expect.soft(duplicated.roles).toEqual(['user'])
      expect.soft(duplicated._verified).toBe(false)

      const loginResponse = await restClient.POST(`/${authSlug}/login`, {
        auth: false,
        body: JSON.stringify({
          email: attackerEmail,
          password: 'test-password',
        }),
      })

      expect(loginResponse.status).not.toBe(200)
    })

    it('should not copy fields denied by read access when duplicating', async () => {
      const source = await payload.create({
        collection: slug,
        data: {
          restrictedField: 'source value',
          title: 'source title',
        },
      })

      createdPostIDs.push(source.id)

      const response = await restClient.POST(`/${slug}/${source.id}/duplicate`, {
        auth: false,
        body: JSON.stringify({}),
      })
      const { doc } = await response.json()

      createdPostIDs.push(doc.id)

      const duplicated = await payload.findByID({
        id: doc.id,
        collection: slug,
      })

      expect.soft(response.status).toBe(200)
      expect.soft(duplicated.title).toBe('source title')
      expect(duplicated.restrictedField ?? null).toBeNull()
    })

    it('should evaluate read access for each array row when duplicating', async () => {
      const source = await payload.create({
        collection: siblingDataSlug,
        data: {
          array: [
            {
              allowPublicReadability: true,
              text: firstArrayText,
            },
            {
              allowPublicReadability: false,
              text: secondArrayText,
            },
          ],
        },
      })

      createdSiblingDataIDs.push(source.id)

      const duplicate = await payload.duplicate({
        id: source.id,
        collection: siblingDataSlug,
        overrideAccess: false,
      })

      createdSiblingDataIDs.push(duplicate.id)

      const duplicated = await payload.findByID({
        id: duplicate.id,
        collection: siblingDataSlug,
      })

      expect.soft(duplicated.array?.[0]?.text).toBe(firstArrayText)
      expect.soft(duplicated.array?.[1]?.allowPublicReadability).toBe(false)
      expect(duplicated.array?.[1]?.text ?? null).toBeNull()
    })

    it('should evaluate read access against the source document when duplicating', async () => {
      const user = await payload.create({
        collection: 'users',
        data: {
          email: 'duplicate-owner@payloadcms.com',
          password: 'test-password',
        },
      })

      createdUserIDs.push(user.id)

      const source = await payload.create({
        collection: ownedDocumentsSlug,
        data: {
          details: {
            ownerNotes: 'source details',
          },
          owner: 'source-owner@payloadcms.com',
          ownerNotes: 'source notes',
        },
      })

      createdOwnedDocumentIDs.push(source.id)

      const duplicate = await payload.duplicate({
        id: source.id,
        collection: ownedDocumentsSlug,
        overrideAccess: false,
        user: { ...user, collection: 'users' },
      })

      createdOwnedDocumentIDs.push(duplicate.id)

      const duplicated = await payload.findByID({
        id: duplicate.id,
        collection: ownedDocumentsSlug,
      })

      expect.soft(duplicated.owner).toBe(user.email)
      expect.soft(duplicated.ownerNotes ?? null).toBeNull()
      expect(duplicated.details?.ownerNotes ?? null).toBeNull()
    })

    it('should not copy rich text block fields denied by read access when duplicating', async () => {
      const user = await payload.create({
        collection: 'users',
        data: {
          email: 'duplicate-owner@payloadcms.com',
          password: 'test-password',
        },
      })

      createdUserIDs.push(user.id)

      const source = await payload.create({
        collection: ownedDocumentsSlug,
        data: {
          content: buildEditorState<SerializedBlockNode>({
            nodes: [
              {
                type: 'block',
                fields: {
                  id: '507f1f77bcf86cd799439011',
                  blockName: '',
                  blockType: 'ownerNote',
                  ownerNotes: 'source block notes',
                },
                format: '',
                version: 2,
              },
            ],
          }),
          owner: 'source-owner@payloadcms.com',
        },
      })

      createdOwnedDocumentIDs.push(source.id)

      const duplicate = await payload.duplicate({
        id: source.id,
        collection: ownedDocumentsSlug,
        overrideAccess: false,
        user: { ...user, collection: 'users' },
      })

      createdOwnedDocumentIDs.push(duplicate.id)

      const duplicated = await payload.findByID({
        id: duplicate.id,
        collection: ownedDocumentsSlug,
      })

      const blockNode = duplicated.content?.root.children[0] as SerializedBlockNode | undefined

      expect.soft(blockNode?.fields.blockType).toBe('ownerNote')
      expect(blockNode?.fields.ownerNotes ?? null).toBeNull()
    })

    it('should not copy rich text nodes removed by read when duplicating', async () => {
      const user = await payload.create({
        collection: 'users',
        data: {
          email: 'duplicate-owner@payloadcms.com',
          password: 'test-password',
        },
      })

      createdUserIDs.push(user.id)

      const source = await payload.create({
        collection: ownedDocumentsSlug,
        data: {
          content: buildEditorState({
            nodes: [
              ...buildEditorState({ text: `${ownerOnlyTextPrefix} source private text` }).root
                .children,
              ...buildEditorState({ text: 'source public text' }).root.children,
            ],
          }),
          owner: 'source-owner@payloadcms.com',
        },
      })

      createdOwnedDocumentIDs.push(source.id)

      const duplicate = await payload.duplicate({
        id: source.id,
        collection: ownedDocumentsSlug,
        overrideAccess: false,
        user: { ...user, collection: 'users' },
      })

      createdOwnedDocumentIDs.push(duplicate.id)

      const duplicated = await payload.findByID({
        id: duplicate.id,
        collection: ownedDocumentsSlug,
        overrideAccess: false,
        user: { ...user, collection: 'users' },
      })

      const duplicatedContent = JSON.stringify(duplicated.content)

      expect.soft(duplicatedContent).toContain('source public text')
      expect(duplicatedContent).not.toContain('source private text')
    })

    it('should keep rich text around links when duplicating', async () => {
      const user = await payload.create({
        collection: 'users',
        data: {
          email: 'duplicate-owner@payloadcms.com',
          password: 'test-password',
        },
      })

      createdUserIDs.push(user.id)

      const source = await payload.create({
        collection: ownedDocumentsSlug,
        data: {
          content: buildEditorState<DefaultNodeTypes>({
            nodes: [
              {
                type: 'paragraph',
                children: [
                  {
                    type: 'text',
                    detail: 0,
                    format: 0,
                    mode: 'normal',
                    style: '',
                    text: 'text before the link',
                    version: 1,
                  },
                  {
                    type: 'link',
                    id: '6750a1b2c3d4e5f6a7b8c9d0',
                    children: [
                      {
                        type: 'text',
                        detail: 0,
                        format: 0,
                        mode: 'normal',
                        style: '',
                        text: 'link text',
                        version: 1,
                      },
                    ],
                    direction: 'ltr',
                    fields: {
                      linkType: 'custom',
                      newTab: false,
                      url: 'https://payloadcms.com',
                    },
                    format: '',
                    indent: 0,
                    version: 3,
                  },
                  {
                    type: 'text',
                    detail: 0,
                    format: 0,
                    mode: 'normal',
                    style: '',
                    text: 'text after the link',
                    version: 1,
                  },
                ],
                direction: 'ltr',
                format: '',
                indent: 0,
                textFormat: 0,
                textStyle: '',
                version: 1,
              },
            ],
          }),
          owner: 'source-owner@payloadcms.com',
        },
      })

      createdOwnedDocumentIDs.push(source.id)

      const duplicate = await payload.duplicate({
        id: source.id,
        collection: ownedDocumentsSlug,
        overrideAccess: false,
        user: { ...user, collection: 'users' },
      })

      createdOwnedDocumentIDs.push(duplicate.id)

      const duplicated = await payload.findByID({
        id: duplicate.id,
        collection: ownedDocumentsSlug,
      })

      expect(duplicated.content).toStrictEqual(source.content)
    })

    it('should keep JSON array items without an id when duplicating', async () => {
      const metadata = {
        items: [{ id: 'first-item', label: 'first item' }, { label: 'second item' }],
      }

      const source = await payload.create({
        collection: ownedDocumentsSlug,
        data: {
          metadata,
          owner: 'source-owner@payloadcms.com',
        },
      })

      createdOwnedDocumentIDs.push(source.id)

      const duplicate = await payload.duplicate({
        id: source.id,
        collection: ownedDocumentsSlug,
        overrideAccess: false,
      })

      createdOwnedDocumentIDs.push(duplicate.id)

      const duplicated = await payload.findByID({
        id: duplicate.id,
        collection: ownedDocumentsSlug,
      })

      expect(duplicated.metadata).toStrictEqual(metadata)
    })

    it('should keep JSON array items that share an id when duplicating', async () => {
      const metadata = {
        items: [
          { id: 'shared-item', label: 'first item' },
          { id: 'shared-item', description: 'second item' },
        ],
      }

      const source = await payload.create({
        collection: ownedDocumentsSlug,
        data: {
          metadata,
          owner: 'source-owner@payloadcms.com',
        },
      })

      createdOwnedDocumentIDs.push(source.id)

      const duplicate = await payload.duplicate({
        id: source.id,
        collection: ownedDocumentsSlug,
        overrideAccess: false,
      })

      createdOwnedDocumentIDs.push(duplicate.id)

      const duplicated = await payload.findByID({
        id: duplicate.id,
        collection: ownedDocumentsSlug,
      })

      expect(duplicated.metadata).toStrictEqual(metadata)
    })

    it('should copy fields denied by read access when duplicating with overrideAccess', async () => {
      const source = await payload.create({
        collection: slug,
        data: {
          restrictedField: 'source value',
        },
      })

      createdPostIDs.push(source.id)

      const duplicate = await payload.duplicate({
        id: source.id,
        collection: slug,
        overrideAccess: true,
      })

      createdPostIDs.push(duplicate.id)

      const duplicated = await payload.findByID({
        id: duplicate.id,
        collection: slug,
      })

      expect(duplicated.restrictedField).toBe('source value')
    })
  })

  describe('Collections', () => {
    describe('document-level delete access', () => {
      const createdDocumentIDs: Array<number | string> = []

      afterEach(async () => {
        await payload.delete({
          collection: docLevelAccessSlug,
          where: {
            id: {
              in: createdDocumentIDs,
            },
          },
        })
        createdDocumentIDs.length = 0
      })

      it('should not run beforeDelete hooks for documents outside delete access', async () => {
        const beforeDeleteCalls: Array<number | string> = []
        const doc = await payload.create({
          collection: docLevelAccessSlug,
          data: {
            approvedForRemoval: false,
          },
        })

        createdDocumentIDs.push(doc.id)

        await expect(
          payload.delete({
            id: doc.id,
            collection: docLevelAccessSlug,
            context: { beforeDeleteCalls },
            overrideAccess: false,
          }),
        ).rejects.toThrow(Forbidden)
        expect(beforeDeleteCalls).toHaveLength(0)
      })

      it('should run beforeDelete hooks for documents within delete access', async () => {
        const beforeDeleteCalls: Array<number | string> = []
        const doc = await payload.create({
          collection: docLevelAccessSlug,
          data: {
            approvedForRemoval: true,
          },
        })

        createdDocumentIDs.push(doc.id)

        const deletedDoc = await payload.delete({
          id: doc.id,
          collection: docLevelAccessSlug,
          context: { beforeDeleteCalls },
          overrideAccess: false,
        })

        expect(deletedDoc.id).toBe(doc.id)
        expect(beforeDeleteCalls).toEqual([doc.id])
      })
    })

    describe('relationship queries', () => {
      const createdPostIDs: (number | string)[] = []
      const createdPostReferenceIDs: (number | string)[] = []

      const createSinglePostReferences = async ({
        isDraft = false,
      }: { isDraft?: boolean } = {}) => {
        const archivedPost = await payload.create({ collection: slug, data: { title: 'archived' } })
        const publicPost = await payload.create({ collection: slug, data: { title: 'public' } })

        createdPostIDs.push(archivedPost.id, publicPost.id)

        const archivedReference = await payload.create({
          collection: postReferencesSlug,
          data: { singlePost: archivedPost.id },
          draft: isDraft,
        })
        const publicReference = await payload.create({
          collection: postReferencesSlug,
          data: { singlePost: publicPost.id },
          draft: isDraft,
        })

        createdPostReferenceIDs.push(archivedReference.id, publicReference.id)

        return { archivedPost, archivedReference, publicPost, publicReference }
      }

      afterEach(async () => {
        for (const id of createdPostReferenceIDs) {
          await payload.delete({ id, collection: postReferencesSlug })
        }
        createdPostReferenceIDs.length = 0

        for (const id of createdPostIDs) {
          await payload.delete({ id, collection: slug })
        }
        createdPostIDs.length = 0
      })

      it('should apply related collection access constraints to relationship queries', async () => {
        const postWithHiddenField = await payload.create({
          collection: slug,
          data: {
            title: 'archived',
          },
        })

        const postWithVisibleField = await payload.create({
          collection: slug,
          data: {
            title: 'public',
          },
        })

        createdPostIDs.push(postWithHiddenField.id, postWithVisibleField.id)

        const postReference = await payload.create({
          collection: postReferencesSlug,
          data: {
            post: [postWithHiddenField.id, postWithVisibleField.id],
          },
        })

        createdPostReferenceIDs.push(postReference.id)

        const response = await restClient.GET(`/${postReferencesSlug}`, {
          query: {
            where: {
              'post.title': {
                equals: 'archived',
              },
            },
          },
        })
        const result = await response.json()

        expect(response.status).toBe(200)
        expect(result.docs).toHaveLength(0)
      })

      it('should handle constrained draft queries through many relationships', async () => {
        const archivedPost = await payload.create({
          collection: slug,
          data: { title: 'archived' },
        })
        const publicPost = await payload.create({
          collection: slug,
          data: { title: 'public' },
        })

        createdPostIDs.push(archivedPost.id, publicPost.id)

        const reference = await payload.create({
          collection: postReferencesSlug,
          data: { post: [archivedPost.id, publicPost.id] },
          draft: true,
        })

        createdPostReferenceIDs.push(reference.id)

        for (const title of ['archived', 'missing']) {
          const result = await payload.find({
            collection: postReferencesSlug,
            draft: true,
            overrideAccess: false,
            where: { 'post.title': { equals: title } },
          })

          expect(result.totalDocs).toBe(0)
        }

        const visibleResult = await payload.find({
          collection: postReferencesSlug,
          draft: true,
          overrideAccess: false,
          where: { 'post.title': { equals: 'public' } },
        })

        expect(visibleResult.docs.map(({ id }) => id)).toEqual([reference.id])
      })

      it('should handle constrained draft queries through single relationships', async () => {
        const archivedPost = await payload.create({
          collection: slug,
          data: { title: 'archived' },
        })
        const publicPost = await payload.create({
          collection: slug,
          data: { title: 'public' },
        })

        createdPostIDs.push(archivedPost.id, publicPost.id)

        const archivedReference = await payload.create({
          collection: postReferencesSlug,
          data: { singlePost: archivedPost.id },
          draft: true,
        })
        const publicReference = await payload.create({
          collection: postReferencesSlug,
          data: { singlePost: publicPost.id },
          draft: true,
        })

        createdPostReferenceIDs.push(archivedReference.id, publicReference.id)

        for (const title of ['archived', 'missing']) {
          const result = await payload.find({
            collection: postReferencesSlug,
            draft: true,
            overrideAccess: false,
            where: { 'singlePost.title': { equals: title } },
          })

          expect(result.totalDocs).toBe(0)
        }

        const visibleResult = await payload.find({
          collection: postReferencesSlug,
          draft: true,
          overrideAccess: false,
          where: { 'singlePost.title': { equals: 'public' } },
        })

        expect(visibleResult.docs.map(({ id }) => id)).toEqual([publicReference.id])
      })

      // Draft joins currently resolve parent IDs only on numeric-ID Drizzle adapters.
      it(
        'should handle constrained draft queries through joined relationships',
        { db: canQueryDraftJoins },
        async () => {
          const reference = await payload.create({
            collection: postReferencesSlug,
            data: {},
            draft: true,
          })

          createdPostReferenceIDs.push(reference.id)

          const archivedPost = await payload.create({
            collection: slug,
            data: { reference: reference.id, title: 'archived' },
          })
          const publicPost = await payload.create({
            collection: slug,
            data: { reference: reference.id, title: 'public' },
          })

          createdPostIDs.push(archivedPost.id, publicPost.id)

          const restrictedResult = await payload.find({
            collection: postReferencesSlug,
            draft: true,
            overrideAccess: false,
            where: {
              or: [
                { 'joinedPosts.title': { equals: 'archived' } },
                { 'joinedPosts.title': { equals: 'missing' } },
              ],
            },
          })

          expect(restrictedResult.totalDocs).toBe(0)

          const visibleResult = await payload.find({
            collection: postReferencesSlug,
            draft: true,
            overrideAccess: false,
            where: { 'joinedPosts.title': { equals: 'public' } },
          })

          expect(visibleResult.docs.map(({ id }) => id)).toEqual([reference.id])
        },
      )

      it('should apply related collection access constraints when querying another related field', async () => {
        const postWithHiddenField = await payload.create({
          collection: slug,
          data: {
            title: 'archived',
            title2: 'archived test',
          },
        })

        const postWithVisibleField = await payload.create({
          collection: slug,
          data: {
            title: 'public',
            title2: 'public test',
          },
        })

        createdPostIDs.push(postWithHiddenField.id, postWithVisibleField.id)

        const postReference = await payload.create({
          collection: postReferencesSlug,
          data: {
            post: [postWithHiddenField.id, postWithVisibleField.id],
          },
        })

        createdPostReferenceIDs.push(postReference.id)

        const response = await restClient.GET(`/${postReferencesSlug}`, {
          auth: false,
          query: {
            where: {
              'post.title2': {
                equals: 'archived test',
              },
            },
          },
        })
        const result = await response.json()

        expect(response.status).toBe(200)
        expect(result.docs).toHaveLength(0)
      })

      it('should apply related collection access constraints to non-hasMany relationship queries', async () => {
        const archivedPost = await payload.create({
          collection: slug,
          data: {
            title: 'archived',
          },
        })

        const publicPost = await payload.create({
          collection: slug,
          data: {
            title: 'public',
          },
        })

        createdPostIDs.push(archivedPost.id, publicPost.id)

        const archivedReference = await payload.create({
          collection: postReferencesSlug,
          data: {
            singlePost: archivedPost.id,
          },
        })

        const publicReference = await payload.create({
          collection: postReferencesSlug,
          data: {
            singlePost: publicPost.id,
          },
        })

        createdPostReferenceIDs.push(archivedReference.id, publicReference.id)

        const hiddenResponse = await restClient.GET(`/${postReferencesSlug}`, {
          auth: false,
          query: {
            where: {
              'singlePost.title': {
                equals: 'archived',
              },
            },
          },
        })
        const hiddenResult = await hiddenResponse.json()

        expect(hiddenResponse.status).toBe(200)
        expect(hiddenResult.docs).toHaveLength(0)

        const visibleResponse = await restClient.GET(`/${postReferencesSlug}`, {
          auth: false,
          query: {
            where: {
              'singlePost.title': {
                equals: 'public',
              },
            },
          },
        })
        const visibleResult = await visibleResponse.json()

        expect(visibleResponse.status).toBe(200)
        expect(visibleResult.docs).toHaveLength(1)
        expect(visibleResult.docs[0].id).toBe(publicReference.id)
      })

      describe('nested relationship queries', () => {
        const createdFullyRestrictedIDs: (number | string)[] = []
        const createdUnrestrictedIDs: (number | string)[] = []

        afterEach(async () => {
          for (const id of createdUnrestrictedIDs) {
            await payload.delete({ id, collection: unrestrictedSlug })
          }
          createdUnrestrictedIDs.length = 0

          for (const id of createdFullyRestrictedIDs) {
            await payload.delete({ id, collection: fullyRestrictedSlug })
          }
          createdFullyRestrictedIDs.length = 0
        })

        const createReferences = async () => {
          const archivedPost = await payload.create({
            collection: slug,
            data: { title: 'archived' },
          })
          const publicPost = await payload.create({
            collection: slug,
            data: { title: 'public' },
          })

          createdPostIDs.push(archivedPost.id, publicPost.id)

          const mixedReference = await payload.create({
            collection: postReferencesSlug,
            data: { post: [archivedPost.id, publicPost.id] },
          })
          const publicReference = await payload.create({
            collection: postReferencesSlug,
            data: { post: [publicPost.id] },
          })
          const archivedReference = await payload.create({
            collection: postReferencesSlug,
            data: { post: [archivedPost.id] },
          })

          createdPostReferenceIDs.push(mixedReference.id, publicReference.id, archivedReference.id)

          return { archivedReference, mixedReference, publicReference }
        }

        it('should apply related collection access constraints to nested contains queries', async () => {
          await createReferences()

          const response = await restClient.GET(`/${postReferencesSlug}`, {
            auth: false,
            query: {
              where: {
                post: {
                  contains: {
                    title: {
                      equals: 'archived',
                    },
                  },
                },
              },
            },
          })
          const result = await response.json()

          expect(response.status).toBe(200)
          expect(result.docs).toHaveLength(0)
        })

        it('should apply related collection access constraints to nested contains like queries', async () => {
          await createReferences()

          const response = await restClient.GET(`/${postReferencesSlug}`, {
            auth: false,
            query: {
              where: {
                post: {
                  contains: {
                    title: {
                      like: 'arch',
                    },
                  },
                },
              },
            },
          })
          const result = await response.json()

          expect(response.status).toBe(200)
          expect(result.docs).toHaveLength(0)
        })

        it('should keep nested contains queries working when the related document is readable', async () => {
          const { mixedReference, publicReference } = await createReferences()

          const response = await restClient.GET(`/${postReferencesSlug}`, {
            auth: false,
            query: {
              where: {
                post: {
                  contains: {
                    title: {
                      equals: 'public',
                    },
                  },
                },
              },
            },
          })
          const result = await response.json()

          expect(response.status).toBe(200)
          expect(result.docs.map(({ id }: { id: number | string }) => id).sort()).toStrictEqual(
            [mixedReference.id, publicReference.id].sort(),
          )
        })

        it('should not apply related collection access constraints when overriding access', async () => {
          const { archivedReference, mixedReference } = await createReferences()

          const result = await payload.find({
            collection: postReferencesSlug,
            overrideAccess: true,
            where: {
              post: {
                contains: {
                  title: {
                    equals: 'archived',
                  },
                },
              },
            },
          })

          expect(result.docs.map(({ id }) => id).sort()).toStrictEqual(
            [archivedReference.id, mixedReference.id].sort(),
          )
        })

        it('should leave a reused nested query unchanged by access constraints', async () => {
          const { archivedReference, mixedReference } = await createReferences()

          const where = {
            post: {
              contains: {
                title: {
                  equals: 'archived',
                },
              },
            },
          }

          const restrictedResult = await payload.find({
            collection: postReferencesSlug,
            overrideAccess: false,
            where,
          })

          const overriddenResult = await payload.find({
            collection: postReferencesSlug,
            overrideAccess: true,
            where,
          })

          expect(restrictedResult.docs).toHaveLength(0)
          expect(where).toStrictEqual({ post: { contains: { title: { equals: 'archived' } } } })
          expect(overriddenResult.docs.map(({ id }) => id).sort()).toStrictEqual(
            [archivedReference.id, mixedReference.id].sort(),
          )
        })

        it('should leave a reused relationship path query unchanged by access constraints', async () => {
          const { archivedReference, mixedReference } = await createReferences()

          const where = {
            'post.title': {
              equals: 'archived',
            },
          }

          const restrictedResult = await payload.find({
            collection: postReferencesSlug,
            overrideAccess: false,
            where,
          })

          const overriddenResult = await payload.find({
            collection: postReferencesSlug,
            overrideAccess: true,
            where,
          })

          expect(restrictedResult.docs).toHaveLength(0)
          expect(where).toStrictEqual({ 'post.title': { equals: 'archived' } })
          expect(overriddenResult.docs.map(({ id }) => id).sort()).toStrictEqual(
            [archivedReference.id, mixedReference.id].sort(),
          )
        })

        it('should reject nested relationship queries when the related collection cannot be read', async () => {
          const restrictedDoc = await payload.create({
            collection: fullyRestrictedSlug,
            data: { name: 'restricted' },
          })

          createdFullyRestrictedIDs.push(restrictedDoc.id)

          const unrestrictedDoc = await payload.create({
            collection: unrestrictedSlug,
            data: { fullyRestrictedDocs: [restrictedDoc.id] },
          })

          createdUnrestrictedIDs.push(unrestrictedDoc.id)

          const response = await restClient.GET(`/${unrestrictedSlug}`, {
            auth: false,
            query: {
              where: {
                fullyRestrictedDocs: {
                  contains: {
                    id: {
                      equals: restrictedDoc.id,
                    },
                  },
                },
              },
            },
          })

          expect(response.status).toBe(400)
        })
      })

      it('should apply related collection access constraints to join field queries', async () => {
        const postReference = await payload.create({
          collection: postReferencesSlug,
          data: {},
        })

        createdPostReferenceIDs.push(postReference.id)

        const archivedPost = await payload.create({
          collection: slug,
          data: {
            reference: postReference.id,
            title: 'archived',
          },
        })

        const publicPost = await payload.create({
          collection: slug,
          data: {
            reference: postReference.id,
            title: 'public',
          },
        })

        createdPostIDs.push(archivedPost.id, publicPost.id)

        const hiddenResponse = await restClient.GET(`/${postReferencesSlug}`, {
          auth: false,
          query: {
            where: {
              'joinedPosts.title': {
                equals: 'archived',
              },
            },
          },
        })
        const hiddenResult = await hiddenResponse.json()

        expect(hiddenResponse.status).toBe(200)
        expect(hiddenResult.docs).toHaveLength(0)

        const visibleResponse = await restClient.GET(`/${postReferencesSlug}`, {
          auth: false,
          query: {
            where: {
              'joinedPosts.title': {
                equals: 'public',
              },
            },
          },
        })
        const visibleResult = await visibleResponse.json()

        expect(visibleResponse.status).toBe(200)
        expect(visibleResult.docs).toHaveLength(1)
        expect(visibleResult.docs[0].id).toBe(postReference.id)
      })

      it('should apply related collection access constraints to an all query on a join field', async () => {
        const postReference = await payload.create({
          collection: postReferencesSlug,
          data: {},
        })

        createdPostReferenceIDs.push(postReference.id)

        const archivedPost = await payload.create({
          collection: slug,
          data: {
            reference: postReference.id,
            title: 'archived',
          },
        })

        const publicPost = await payload.create({
          collection: slug,
          data: {
            reference: postReference.id,
            title: 'public',
          },
        })

        createdPostIDs.push(archivedPost.id, publicPost.id)

        const where = {
          id: { equals: postReference.id },
          'joinedPosts.title': { all: ['archived'] },
        }

        const visible = await payload.find({
          collection: postReferencesSlug,
          where,
        })

        // The public post passes the read constraint and the archived post the `all` query, so a
        // reference only stays hidden when both are tested on the same joined post.
        const hiddenResponse = await restClient.GET(`/${postReferencesSlug}`, {
          auth: false,
          query: { where },
        })
        const hiddenResult = await hiddenResponse.json()

        expect(visible.docs.map(({ id }) => id)).toEqual([postReference.id])
        expect(hiddenResponse.status).toBe(200)
        expect(hiddenResult.docs).toHaveLength(0)
      })

      it('should apply related collection access constraints to hasMany join field queries', async () => {
        const postReference = await payload.create({
          collection: postReferencesSlug,
          data: {},
        })

        createdPostReferenceIDs.push(postReference.id)

        const archivedPost = await payload.create({
          collection: slug,
          data: {
            references: [postReference.id],
            title: 'archived',
          },
        })

        const publicPost = await payload.create({
          collection: slug,
          data: {
            references: [postReference.id],
            title: 'public',
          },
        })

        createdPostIDs.push(archivedPost.id, publicPost.id)

        const hiddenResponse = await restClient.GET(`/${postReferencesSlug}`, {
          auth: false,
          query: {
            where: {
              'joinedPostsMany.title': {
                equals: 'archived',
              },
            },
          },
        })
        const hiddenResult = await hiddenResponse.json()

        expect(hiddenResponse.status).toBe(200)
        expect(hiddenResult.docs).toHaveLength(0)

        const visibleResponse = await restClient.GET(`/${postReferencesSlug}`, {
          auth: false,
          query: {
            where: {
              'joinedPostsMany.title': {
                equals: 'public',
              },
            },
          },
        })
        const visibleResult = await visibleResponse.json()

        expect(visibleResponse.status).toBe(200)
        expect(visibleResult.docs).toHaveLength(1)
        expect(visibleResult.docs[0].id).toBe(postReference.id)
      })

      it('should reject nested queries against a polymorphic join field', async () => {
        const postReference = await payload.create({
          collection: postReferencesSlug,
          data: {},
        })

        createdPostReferenceIDs.push(postReference.id)

        const archivedPost = await payload.create({
          collection: slug,
          data: {
            reference: postReference.id,
            title: 'archived',
          },
        })

        createdPostIDs.push(archivedPost.id)

        await expect(
          payload.find({
            collection: postReferencesSlug,
            overrideAccess: false,
            where: {
              'polymorphicJoinedPosts.title': {
                equals: 'archived',
              },
            },
          }),
        ).rejects.toThrow('Not supported')
      })

      it('should reject nested queries against a join with a polymorphic on relationship', async () => {
        const postReference = await payload.create({
          collection: postReferencesSlug,
          data: {},
        })

        createdPostReferenceIDs.push(postReference.id)

        const archivedPost = await payload.create({
          collection: slug,
          data: {
            polymorphicReference: { relationTo: postReferencesSlug, value: postReference.id },
            title: 'archived',
          },
        })

        createdPostIDs.push(archivedPost.id)

        const where = {
          'joinedPostsPolymorphicOn.title': {
            equals: 'archived',
          },
        }

        await expect(
          payload.find({ collection: postReferencesSlug, overrideAccess: false, where }),
        ).rejects.toThrow('Not supported')

        await expect(
          payload.find({ collection: postReferencesSlug, overrideAccess: true, where }),
        ).rejects.toThrow('Not supported')
      })

      it('should not apply parent query constraints to a related collections nested query', async () => {
        const child = await payload.create({
          collection: accessRelationChildSlug,
          data: { name: 'child', nested: { isActive: true } },
        })

        const parent = await payload.create({
          collection: accessRelationParentSlug,
          data: { child: child.id, status: 'published', title: 'parent' },
        })

        const result = await payload.find({
          collection: accessRelationParentSlug,
          overrideAccess: false,
          where: {
            'child.nested.isActive': { equals: true },
          },
        })

        await payload.delete({ id: parent.id, collection: accessRelationParentSlug })
        await payload.delete({ id: child.id, collection: accessRelationChildSlug })

        expect(result.docs).toHaveLength(1)
        expect(result.docs[0]!.id).toBe(parent.id)
      })

      it('should apply the related collection constraint through a self-referential relationship', async () => {
        const parentA = await payload.create({
          collection: selfReferentialSlug,
          data: { isPublic: false, label: 'target' },
        })
        const parentB = await payload.create({
          collection: selfReferentialSlug,
          data: { isPublic: true, label: 'target' },
        })
        const childA = await payload.create({
          collection: selfReferentialSlug,
          data: { isPublic: true, label: 'child-a', parent: parentA.id },
        })
        const childB = await payload.create({
          collection: selfReferentialSlug,
          data: { isPublic: true, label: 'child-b', parent: parentB.id },
        })

        // `parent` points back to the same collection, whose access control returns a where
        // constraint that must also apply to the related document.
        const result = await payload.find({
          collection: selfReferentialSlug,
          overrideAccess: false,
          where: {
            'parent.label': { equals: 'target' },
          },
        })

        const ids = [parentA.id, parentB.id, childA.id, childB.id]
        for (const id of ids) {
          await payload.delete({ id, collection: selfReferentialSlug })
        }

        expect(result.docs).toHaveLength(1)
        expect(result.docs[0]!.id).toBe(childB.id)
      })

      it('should handle constrained relationship updates through virtual fields', async () => {
        const { archivedPost, archivedReference, publicPost, publicReference } =
          await createSinglePostReferences()

        const restrictedResult = await payload.update({
          collection: postReferencesSlug,
          data: { singlePost: publicPost.id },
          overrideAccess: false,
          where: { postTitle: { equals: 'archived' } },
        })

        expect(restrictedResult.docs).toHaveLength(0)
        expect(
          (await payload.findByID({ id: archivedReference.id, collection: postReferencesSlug }))
            .singlePost,
        ).toMatchObject({ id: archivedPost.id })

        const visibleResult = await payload.update({
          collection: postReferencesSlug,
          data: { singlePost: archivedPost.id },
          overrideAccess: false,
          where: { postTitle: { equals: 'public' } },
        })

        expect(visibleResult.docs.map(({ id }) => id)).toEqual([publicReference.id])
      })

      it('should handle constrained draft updates through virtual fields', async () => {
        const { archivedPost, archivedReference, publicPost, publicReference } =
          await createSinglePostReferences({ isDraft: true })

        const restrictedResult = await payload.update({
          collection: postReferencesSlug,
          data: { singlePost: publicPost.id },
          draft: true,
          overrideAccess: false,
          where: { postTitle: { equals: 'archived' } },
        })

        expect(restrictedResult.docs).toHaveLength(0)
        expect(
          (
            await payload.findByID({
              id: archivedReference.id,
              collection: postReferencesSlug,
              draft: true,
            })
          ).singlePost,
        ).toMatchObject({ id: archivedPost.id })

        const visibleResult = await payload.update({
          collection: postReferencesSlug,
          data: { singlePost: archivedPost.id },
          draft: true,
          overrideAccess: false,
          where: { postTitle: { equals: 'public' } },
        })

        expect(visibleResult.docs.map(({ id }) => id)).toEqual([publicReference.id])
      })

      it('should handle constrained relationship deletes through virtual fields', async () => {
        const { archivedReference, publicReference } = await createSinglePostReferences()

        const restrictedResult = await payload.delete({
          collection: postReferencesSlug,
          overrideAccess: false,
          where: { postTitle: { equals: 'archived' } },
        })

        for (const doc of restrictedResult.docs) {
          createdPostReferenceIDs.splice(createdPostReferenceIDs.indexOf(doc.id), 1)
        }

        expect(restrictedResult.docs).toHaveLength(0)
        expect(
          await payload.findByID({ id: archivedReference.id, collection: postReferencesSlug }),
        ).toMatchObject({ id: archivedReference.id })

        const visibleResult = await payload.delete({
          collection: postReferencesSlug,
          overrideAccess: false,
          where: { postTitle: { equals: 'public' } },
        })

        expect(visibleResult.docs.map(({ id }) => id)).toEqual([publicReference.id])
        createdPostReferenceIDs.splice(createdPostReferenceIDs.indexOf(publicReference.id), 1)
      })

      it('should handle constrained version queries through virtual fields', async () => {
        const { publicReference } = await createSinglePostReferences({ isDraft: true })

        const restrictedResult = await payload.findVersions({
          collection: postReferencesSlug,
          overrideAccess: false,
          where: { 'version.postTitle': { equals: 'archived' } },
        })

        expect(restrictedResult.docs).toHaveLength(0)

        const visibleResult = await payload.findVersions({
          collection: postReferencesSlug,
          overrideAccess: false,
          where: { 'version.postTitle': { equals: 'public' } },
        })

        expect(visibleResult.docs.map(({ parent }) => parent)).toContain(publicReference.id)
      })
    })
    describe('restricted collection', () => {
      it('field without read access should not show', async () => {
        const { id } = await createDoc({ restrictedField: 'restricted' })

        const retrievedDoc = await payload.findByID({ id, collection: slug, overrideAccess: false })

        expect(retrievedDoc.restrictedField).toBeUndefined()
      })

      vitestIt.each(['AND', 'OR', 'AnD', 'oR'])(
        'should validate field read access inside case-insensitive %s conditions',
        async (logicalOperator) => {
          const { id } = await createDoc({ restrictedField: 'restricted' })

          await expect(
            payload.find({
              collection: slug,
              overrideAccess: false,
              where: {
                [logicalOperator]: [
                  {
                    id: { equals: id },
                  },
                  {
                    restrictedField: {
                      equals: 'restricted',
                    },
                  },
                ],
              },
            }),
          ).rejects.toThrow('The following path cannot be queried: restrictedField')
        },
      )

      it('should reject array-valued field conditions', async () => {
        await expect(
          payload.find({
            collection: slug,
            overrideAccess: false,
            where: {
              restrictedField: [{ equals: 'restricted' }],
            } as any,
          }),
        ).rejects.toThrow('The following path cannot be queried: restrictedField')
      })

      it('should respect access control for join request where queries of relationship properties', async () => {
        const post = await createDoc({})
        await createDoc({ name: 'test', post: post.id }, 'relation-restricted')
        await expect(
          payload.find({
            collection: 'relation-restricted',
            overrideAccess: false,
            where: {
              'post.restrictedField': {
                equals: 'restricted',
              },
            },
          }),
        ).rejects.toThrow('The following path cannot be queried: restrictedField')
      })

      it('should reject constrained sort paths', async () => {
        const requests = [
          payload.find({
            collection: slug,
            overrideAccess: false,
            sort: 'restrictedField',
          }),
          payload.find({
            collection: 'relation-restricted',
            overrideAccess: false,
            sort: 'post.restrictedField',
          }),
          payload.find({
            collection: 'relation-restricted',
            overrideAccess: false,
            sort: 'postLabel',
          }),
          payload.find({
            collection: 'relation-restricted',
            overrideAccess: false,
            sort: 'unrestrictedDoc.hiddenName',
          }),
          payload.find({
            collection: slug,
            overrideAccess: false,
            sort: 'restrictedField.en',
          }),
          payload.find({
            collection: 'relation-restricted',
            overrideAccess: false,
          }),
          payload.find({
            collection: slug,
            joins: {
              relatedItems: {
                sort: 'rank',
              },
            },
            overrideAccess: false,
          }),
          payload.update({
            collection: 'relation-restricted',
            data: {
              name: 'updated',
            },
            limit: 1,
            overrideAccess: false,
            sort: 'rank',
            where: {},
          }),
          payload.find({
            collection: 'fields-and-top-access',
            draft: true,
            overrideAccess: false,
            sort: 'secret',
          }),
          payload.findVersions({
            collection: 'fields-and-top-access',
            overrideAccess: false,
            sort: 'version.secret',
          }),
        ]

        await Promise.all(
          requests.map((request) =>
            expect(request).rejects.toThrow('The following path cannot be queried'),
          ),
        )
      })

      it('field without read access should not show when overrideAccess: true', async () => {
        const { id, restrictedField } = await createDoc({ restrictedField: 'restricted' })

        const retrievedDoc = await payload.findByID({ id, collection: slug, overrideAccess: true })

        expect(retrievedDoc.restrictedField).toStrictEqual(restrictedField)
      })

      it('field without read access should not show when overrideAccess default', async () => {
        const { id, restrictedField } = await createDoc({ restrictedField: 'restricted' })

        const retrievedDoc = await payload.findByID({ id, collection: slug })

        expect(retrievedDoc.restrictedField).toStrictEqual(restrictedField)
      })
    })
    describe('non-enumerated request properties passed to access control', () => {
      it('access control ok when passing request headers', async () => {
        const req = {
          headers: requestHeaders,
        } as PayloadRequest
        const name = 'name'
        const overrideAccess = false

        const { id } = await createDoc({ name }, relyOnRequestHeadersSlug, {
          overrideAccess,
          req,
        })
        const docById = await payload.findByID({
          id,
          collection: relyOnRequestHeadersSlug,
          overrideAccess,
          req,
        })
        const { docs: docsByName } = await payload.find({
          collection: relyOnRequestHeadersSlug,
          overrideAccess,
          req,
          where: {
            name: {
              equals: name,
            },
          },
        })

        expect(docById).not.toBeUndefined()
        expect(docsByName.length).toBeGreaterThan(0)
      })

      it('access control fails when omitting request headers', async () => {
        const name = 'name'
        const overrideAccess = false

        await expect(() =>
          createDoc({ name }, relyOnRequestHeadersSlug, {
            overrideAccess,
          }),
        ).rejects.toThrow(Forbidden)
        const { id } = await createDoc({ name }, relyOnRequestHeadersSlug)

        await expect(() =>
          payload.findByID({ id, collection: relyOnRequestHeadersSlug, overrideAccess }),
        ).rejects.toThrow(Forbidden)

        await expect(() =>
          payload.find({
            collection: relyOnRequestHeadersSlug,
            overrideAccess,
            where: {
              name: {
                equals: name,
              },
            },
          }),
        ).rejects.toThrow(Forbidden)
      })
    })
  })

  describe('Override Access', () => {
    describe('Fields', () => {
      it('should allow overrideAccess: false', async () => {
        const req = async () =>
          await payload.update({
            id: post1.id,
            collection: slug,
            data: { restrictedField: restricted.id },
            overrideAccess: false, // this should respect access control
          })

        await expect(req).rejects.toThrow(Forbidden)
      })

      it('should allow overrideAccess: true', async () => {
        const doc = await payload.update({
          id: post1.id,
          collection: slug,
          data: { restrictedField: restricted.id },
          overrideAccess: true, // this should override access control
        })

        expect(doc).toMatchObject({ id: post1.id })
      })

      it('should allow overrideAccess by default', async () => {
        const doc = await payload.update({
          id: post1.id,
          collection: slug,
          data: { restrictedField: restricted.id },
        })

        expect(doc).toMatchObject({ id: post1.id })
      })

      it('should allow overrideAccess: false - update many', async () => {
        const req = async () =>
          await payload.update({
            collection: slug,
            data: { restrictedField: restricted.id },
            overrideAccess: false, // this should respect access control
            where: {
              id: { equals: post1.id },
            },
          })

        await expect(req).rejects.toThrow(Forbidden)
      })

      it('should allow overrideAccess: true - update many', async () => {
        const doc = await payload.update({
          collection: slug,
          data: { restrictedField: restricted.id },
          overrideAccess: true, // this should override access control
          where: {
            id: { equals: post1.id },
          },
        })

        expect(doc.docs[0]).toMatchObject({ id: post1.id })
      })

      it('should allow overrideAccess by default - update many', async () => {
        const doc = await payload.update({
          collection: slug,
          data: { restrictedField: restricted.id },
          where: {
            id: { equals: post1.id },
          },
        })

        expect(doc.docs[0]).toMatchObject({ id: post1.id })
      })
    })

    describe('Collections', () => {
      const updatedName = 'updated'

      it('should allow overrideAccess: false', async () => {
        const req = async () =>
          await payload.update({
            id: restricted.id,
            collection: fullyRestrictedSlug,
            data: { name: updatedName },
            overrideAccess: false, // this should respect access control
          })

        await expect(req).rejects.toThrow(Forbidden)
      })

      it('should allow overrideAccess: true', async () => {
        const doc = await payload.update({
          id: restricted.id,
          collection: fullyRestrictedSlug,
          data: { name: updatedName },
          overrideAccess: true, // this should override access control
        })

        expect(doc).toMatchObject({ id: restricted.id, name: updatedName })
      })

      it('should allow overrideAccess by default', async () => {
        const doc = await payload.update({
          id: restricted.id,
          collection: fullyRestrictedSlug,
          data: { name: updatedName },
        })

        expect(doc).toMatchObject({ id: restricted.id, name: updatedName })
      })

      it('should allow overrideAccess: false - update many', async () => {
        const req = async () =>
          await payload.update({
            collection: fullyRestrictedSlug,
            data: { name: updatedName },
            overrideAccess: false, // this should respect access control
            where: {
              id: { equals: restricted.id },
            },
          })

        await expect(req).rejects.toThrow(Forbidden)
      })

      it('should allow overrideAccess: true - update many', async () => {
        const doc = await payload.update({
          collection: fullyRestrictedSlug,
          data: { name: updatedName },
          overrideAccess: true, // this should override access control
          where: {
            id: { equals: restricted.id },
          },
        })

        expect(doc.docs[0]).toMatchObject({ id: restricted.id, name: updatedName })
      })

      it('should allow overrideAccess by default - update many', async () => {
        const doc = await payload.update({
          collection: fullyRestrictedSlug,
          data: { name: updatedName },
          where: {
            id: { equals: restricted.id },
          },
        })

        expect(doc.docs[0]).toMatchObject({ id: restricted.id, name: updatedName })
      })
    })
  })

  describe('Querying', () => {
    it('should reject session queries without a user', async () => {
      await expect(
        payload.find({
          collection: publicUsersSlug,
          overrideAccess: false,
          where: { 'sessions.id': { equals: 'session-id' } },
        }),
      ).rejects.toThrow('The following path cannot be queried: sessions.id')
    })

    describe('findDistinct', () => {
      const createNotUpdateDocumentIDs: (number | string)[] = []
      const parentDocumentIDs: (number | string)[] = []
      const userRestrictedDocumentIDs: (number | string)[] = []

      afterEach(async () => {
        await Promise.all(
          parentDocumentIDs.map((id) => payload.delete({ id, collection: unrestrictedSlug })),
        )
        await Promise.all(
          createNotUpdateDocumentIDs.map((id) =>
            payload.delete({ id, collection: createNotUpdateCollectionSlug }),
          ),
        )
        await Promise.all(
          userRestrictedDocumentIDs.map((id) =>
            payload.delete({ id, collection: userRestrictedCollectionSlug }),
          ),
        )

        createNotUpdateDocumentIDs.length = 0
        parentDocumentIDs.length = 0
        userRestrictedDocumentIDs.length = 0
      })

      it('should constrain distinct paths by related collection read access', async () => {
        const availableDocument = await payload.create({
          collection: userRestrictedCollectionSlug,
          data: { name: 'available' },
        })
        const archivedDocument = await payload.create({
          collection: userRestrictedCollectionSlug,
          data: { name: 'archived' },
        })
        userRestrictedDocumentIDs.push(availableDocument.id, archivedDocument.id)
        const parentDocument = await payload.create({
          collection: unrestrictedSlug,
          data: { userRestrictedDocs: [availableDocument.id, archivedDocument.id] },
        })
        parentDocumentIDs.push(parentDocument.id)

        const result = await payload.findDistinct({
          collection: unrestrictedSlug,
          field: 'userRestrictedDocs.name' as any,
          limit: 1,
          overrideAccess: false,
        })

        expect(result).toMatchObject({
          totalDocs: 1,
          values: [{ 'userRestrictedDocs.name': 'available' }],
        })
      })

      it('should reject distinct paths through collections with denied read access', async () => {
        await expect(
          payload.findDistinct({
            collection: unrestrictedSlug,
            field: 'fullyRestrictedDocs.name' as any,
            overrideAccess: false,
          }),
        ).rejects.toThrow('The following path cannot be queried: fullyRestrictedDocs.name')
      })

      it('should return no distinct values for denied related access when errors are disabled', async () => {
        const result = await payload.findDistinct({
          collection: unrestrictedSlug,
          disableErrors: true,
          field: 'fullyRestrictedDocs.name' as any,
          overrideAccess: false,
        })

        expect(result).toMatchObject({ totalDocs: 0, values: [] })
      })

      it('should validate related access for terminal IDs reached through joins', async () => {
        await expect(
          payload.findDistinct({
            collection: unrestrictedSlug,
            field: 'restrictedRelatedItems.id' as any,
            overrideAccess: false,
          }),
        ).rejects.toThrow(
          'Field restrictedRelatedItems.id was not found in the collection unrestricted',
        )
      })

      it('should reject distinct paths through unreadable relationship fields', async () => {
        await expect(
          payload.findDistinct({
            collection: unrestrictedSlug,
            field: 'restrictedUserDocs.name' as any,
            overrideAccess: false,
          }),
        ).rejects.toThrow('The following path cannot be queried')
      })

      it('should find distinct values through readable relationships', async () => {
        const relatedDocument = await payload.create({
          collection: createNotUpdateCollectionSlug,
          data: { name: 'available' },
        })
        createNotUpdateDocumentIDs.push(relatedDocument.id)
        const parentDocument = await payload.create({
          collection: unrestrictedSlug,
          data: { createNotUpdateDocs: [relatedDocument.id] },
        })
        parentDocumentIDs.push(parentDocument.id)

        const result = await payload.findDistinct({
          collection: unrestrictedSlug,
          field: 'createNotUpdateDocs.name' as any,
          overrideAccess: false,
        })

        expect(result.values).toStrictEqual([{ 'createNotUpdateDocs.name': 'available' }])
      })

      it('should find distinct relationship IDs without reading the related collection', async () => {
        const relatedDocument = await payload.create({
          collection: userRestrictedCollectionSlug,
          data: { name: 'archived' },
        })
        userRestrictedDocumentIDs.push(relatedDocument.id)
        const parentDocument = await payload.create({
          collection: unrestrictedSlug,
          data: { userRestrictedDoc: relatedDocument.id },
        })
        parentDocumentIDs.push(parentDocument.id)

        const result = await payload.findDistinct({
          collection: unrestrictedSlug,
          field: 'userRestrictedDoc.id' as any,
          overrideAccess: false,
        })

        expect(result.values).toStrictEqual([{ 'userRestrictedDoc.id': relatedDocument.id }])
      })

      it('should allow distinct paths through constrained relationships when overriding access', async () => {
        const relatedDocument = await payload.create({
          collection: userRestrictedCollectionSlug,
          data: { name: 'archived' },
        })
        userRestrictedDocumentIDs.push(relatedDocument.id)
        const parentDocument = await payload.create({
          collection: unrestrictedSlug,
          data: { userRestrictedDocs: [relatedDocument.id] },
        })
        parentDocumentIDs.push(parentDocument.id)

        const result = await payload.findDistinct({
          collection: unrestrictedSlug,
          field: 'userRestrictedDocs.name' as any,
          overrideAccess: true,
        })

        expect(result.values).toStrictEqual([{ 'userRestrictedDocs.name': 'archived' }])
      })

      it('should find distinct hidden values when hidden fields are explicitly shown', async () => {
        const parentDocument = await payload.create({
          collection: unrestrictedSlug,
          data: { hiddenName: 'visible by request' } as any,
        })
        parentDocumentIDs.push(parentDocument.id)

        const result = await payload.findDistinct({
          collection: unrestrictedSlug,
          field: 'hiddenName' as any,
          overrideAccess: false,
          showHiddenFields: true,
        })

        expect(result.values).toStrictEqual([{ hiddenName: 'visible by request' }])
      })

      it('should find distinct nested hidden values when hidden fields are explicitly shown', async () => {
        const relatedDocument = await payload.create({
          collection: createNotUpdateCollectionSlug,
          data: { name: 'available', hiddenName: 'visible by request' } as any,
        })
        createNotUpdateDocumentIDs.push(relatedDocument.id)
        const parentDocument = await payload.create({
          collection: unrestrictedSlug,
          data: { createNotUpdateDocs: [relatedDocument.id] },
        })
        parentDocumentIDs.push(parentDocument.id)

        const result = await payload.findDistinct({
          collection: unrestrictedSlug,
          field: 'createNotUpdateDocs.hiddenName' as any,
          overrideAccess: false,
          showHiddenFields: true,
        })

        expect(result.values).toStrictEqual([
          { 'createNotUpdateDocs.hiddenName': 'visible by request' },
        ])
      })

      it('should preserve forbidden errors for hidden distinct fields', async () => {
        await expect(
          payload.findDistinct({
            collection: unrestrictedSlug,
            field: 'hiddenName' as any,
            overrideAccess: false,
          }),
        ).rejects.toMatchObject({ status: 403 })
      })

      it('should preserve forbidden errors for unreadable distinct fields', async () => {
        await expect(
          payload.findDistinct({
            collection: unrestrictedSlug,
            field: 'restrictedName' as any,
            overrideAccess: false,
          }),
        ).rejects.toMatchObject({ status: 403 })
      })

      it('should preserve forbidden errors for nested hidden distinct fields', async () => {
        await expect(
          payload.findDistinct({
            collection: unrestrictedSlug,
            field: 'fullyRestrictedDocs.hiddenName' as any,
            overrideAccess: false,
          }),
        ).rejects.toMatchObject({ status: 403 })
      })

      it('should preserve forbidden errors for nested unreadable fields when errors are disabled', async () => {
        await expect(
          payload.findDistinct({
            collection: unrestrictedSlug,
            disableErrors: true,
            field: 'fullyRestrictedDocs.restrictedName' as any,
            overrideAccess: false,
          }),
        ).rejects.toMatchObject({ status: 403 })
      })
    })

    it('should respect query constraint using hidden field', async () => {
      await payload.create({
        collection: hiddenAccessSlug,
        data: {
          title: 'hello',
        },
      })

      await payload.create({
        collection: hiddenAccessSlug,
        data: {
          hidden: true,
          title: 'hello',
        },
      })

      const { docs } = await payload.find({
        collection: hiddenAccessSlug,
        overrideAccess: false,
      })

      expect(docs).toHaveLength(1)
    })

    it('should build the read permissions of a collection once per query with several paths and a sort', async () => {
      const config = payload.collections[hiddenAccessCountSlug].config
      const titleField = config.fields.find((field) => 'name' in field && field.name === 'title')
      const readAccess = vitest.fn(() => true)
      const originalAccess = titleField && 'access' in titleField ? titleField.access : undefined

      if (!titleField || !('access' in titleField)) {
        throw new Error('title field not found')
      }

      titleField.access = { read: readAccess }

      try {
        await payload.find({
          collection: hiddenAccessCountSlug,
          overrideAccess: false,
          sort: '-title',
          where: {
            and: [
              { title: { equals: 'no-such-title' } },
              { title: { not_equals: 'other' } },
              { title: { like: 'no' } },
            ],
          },
        })

        expect(readAccess).toHaveBeenCalledTimes(1)
      } finally {
        titleField.access = originalAccess
      }
    })

    it('should respect query constraint using hidden field on count', async () => {
      await payload.create({
        collection: hiddenAccessCountSlug,
        data: {
          title: 'hello',
        },
      })

      await payload.create({
        collection: hiddenAccessCountSlug,
        data: {
          hidden: true,
          title: 'hello',
        },
      })

      const { totalDocs } = await payload.count({
        collection: hiddenAccessCountSlug,
        overrideAccess: false,
      })

      expect(totalDocs).toBe(1)
    })

    it('should respect query constraint using hidden field on versions', async () => {
      await payload.create({
        collection: restrictedVersionsSlug,
        data: {
          name: 'match',
          hidden: true,
        },
      })

      await payload.create({
        collection: restrictedVersionsSlug,
        data: {
          name: 'match',
          hidden: false,
        },
      })

      const { docs } = await payload.findVersions({
        collection: restrictedVersionsSlug,
        overrideAccess: false,
        where: {
          'version.name': { equals: 'match' },
        },
      })

      expect(docs).toHaveLength(1)
    })

    it('should ignore false access on query constraint added by top collection level access control', async () => {
      await payload.create({
        collection: 'fields-and-top-access',
        data: { secret: 'will-fail-access-read' },
      })
      const { id: hitID } = await payload.create({
        collection: 'fields-and-top-access',
        data: { secret: 'will-success-access-read' },
      })
      await payload.create({
        collection: 'fields-and-top-access',
        data: { secret: 'will-fail-access-read' },
      })

      // assert find, only will-success should be in the result
      const resFind = await payload.find({
        collection: 'fields-and-top-access',
        overrideAccess: false,
      })
      expect(resFind.docs[0].id).toBe(hitID)
      expect(resFind.docs).toHaveLength(1)

      // assert find draft: true
      const resFindDraft = await payload.find({
        collection: 'fields-and-top-access',
        draft: true,
        overrideAccess: false,
      })

      expect(resFindDraft.docs).toHaveLength(1)
      expect(resFind.docs[0].id).toBe(hitID)

      // assert findByID
      const res = await payload.findByID({
        id: hitID,
        collection: 'fields-and-top-access',
        overrideAccess: false,
      })

      expect(res).toBeTruthy()
    })

    it('should ignore false access in versions on query constraint added by top collection level access control', async () => {
      // clean up
      await payload.delete({ collection: 'fields-and-top-access', where: {} })

      await payload.create({
        collection: 'fields-and-top-access',
        data: { secret: 'will-fail-access-read' },
      })
      const { id: hitID } = await payload.create({
        collection: 'fields-and-top-access',
        data: { secret: 'will-success-access-read' },
      })
      await payload.create({
        collection: 'fields-and-top-access',
        data: { secret: 'will-fail-access-read' },
      })

      // Assert findVersions only will-success should be in the result
      const resFind = await payload.findVersions({
        collection: 'fields-and-top-access',
        overrideAccess: false,
      })
      expect(resFind.docs).toHaveLength(1)

      const version = resFind.docs[0]
      expect(version.parent).toBe(hitID)

      // Assert findVersionByID
      const res = await payload.findVersionByID({
        id: version.id,
        collection: 'fields-and-top-access',
        overrideAccess: false,
      })

      expect(res).toBeTruthy()
    })
  })

  describe('Auth - Local API', () => {
    it('should not allow reset password if forgotPassword expiration token is expired', async () => {
      // Mock Date.now() to simulate the forgotPassword call happening 1 hour ago (default is 1 hour)
      const originalDateNow = Date.now
      const mockDateNow = vitest.spyOn(Date, 'now').mockImplementation(() => {
        // Move the current time back by 1 hour
        return originalDateNow() - 60 * 60 * 1000
      })

      let forgot
      try {
        // Call forgotPassword while the mocked Date.now() is active
        forgot = await payload.forgotPassword({
          collection: 'users',
          data: {
            email: 'dev@payloadcms.com',
          },
        })
      } finally {
        // Restore the original Date.now() after the forgotPassword call
        mockDateNow.mockRestore()
      }

      // Attempt to reset password, which should fail because the token is expired
      await expect(
        payload.resetPassword({
          collection: 'users',
          data: {
            password: 'test',
            token: forgot,
          },
          overrideAccess: true,
        }),
      ).rejects.toThrow('Token is either invalid or has expired.')
    })
  })

  describe('async parent permission inheritance', () => {
    it('should inherit async parent field permissions to nested children', async () => {
      const doc = await payload.create({
        collection: asyncParentSlug,
        data: {
          title: 'Test Document',
        },
      })

      const req = await createLocalReq(
        {
          user: {
            id: 123 as any,
            collection: 'users',
            createdAt: new Date().toISOString(),
            email: 'test@test.com',
            roles: ['admin'],
            updatedAt: new Date().toISOString(),
          },
        },
        payload,
      )

      // Get permissions with admin user (should have access)
      const permissions = await getEntityPermissions({
        id: doc.id,
        blockReferencesPermissions: {} as any,
        entity: payload.collections[asyncParentSlug].config,
        entityType: 'collection',
        fetchData: true,
        operations: ['read', 'update'],
        req,
      })

      expect(permissions).toEqual({
        fields: {
          createdAt: { read: { permission: true }, update: { permission: true } },
          parentField: {
            read: { permission: true },
            update: { permission: true },
            fields: {
              childField1: { read: { permission: true }, update: { permission: true } },
              childField2: { read: { permission: true }, update: { permission: true } },
              nestedGroup: {
                read: { permission: true },
                update: { permission: true },
                fields: {
                  deepChild1: {
                    read: { permission: true },
                    update: { permission: true },
                  },
                  deepChild2: {
                    read: { permission: true },
                    update: { permission: true },
                  },
                },
              },
            },
          },
          title: { read: { permission: true }, update: { permission: true } },
          updatedAt: { read: { permission: true }, update: { permission: true } },
        },
        read: { permission: true },
        update: { permission: true },
      } satisfies CollectionPermission)
    })

    it('should correctly deny access when async parent denies (non-admin user)', async () => {
      const doc = await payload.create({
        collection: asyncParentSlug,
        data: {
          title: 'Test Document 2',
        },
      })

      // Create non-admin user request
      const nonAdminReq = await createLocalReq(
        {
          user: {
            id: 456 as any,
            collection: 'users',
            createdAt: new Date().toISOString(),
            email: 'user@test.com',
            roles: ['user'], // Not admin
            updatedAt: new Date().toISOString(),
          },
        },
        payload,
      )

      const permissions = await getEntityPermissions({
        id: doc.id,
        blockReferencesPermissions: {} as any,
        entity: payload.collections[asyncParentSlug].config,
        entityType: 'collection',
        fetchData: true,
        operations: ['read', 'update'],
        req: nonAdminReq,
      })

      expect(permissions).toEqual({
        fields: {
          createdAt: { read: { permission: true }, update: { permission: true } },
          parentField: {
            read: { permission: false },
            update: { permission: false },
            fields: {
              childField1: { read: { permission: false }, update: { permission: false } },
              childField2: { read: { permission: false }, update: { permission: false } },
              nestedGroup: {
                read: { permission: false },
                update: { permission: false },
                fields: {
                  deepChild1: {
                    read: { permission: false },
                    update: { permission: false },
                  },
                  deepChild2: {
                    read: { permission: false },
                    update: { permission: false },
                  },
                },
              },
            },
          },
          title: { read: { permission: true }, update: { permission: true } },
          updatedAt: { read: { permission: true }, update: { permission: true } },
        },
        read: { permission: true },
        update: { permission: true },
      } satisfies CollectionPermission)
    })
  })

  describe('Framework-managed collections', () => {
    const lockedDocumentsSlug = 'payload-locked-documents'

    let adminUser: User
    let publicUser: PublicUser
    let lockedDocument: PayloadLockedDocument

    beforeAll(async () => {
      const adminLogin = await payload.login({
        collection: 'users',
        data: {
          email: devUser.email,
          password: devUser.password,
        },
      })

      const publicLogin = await payload.login({
        collection: publicUsersSlug,
        data: {
          email: publicUserEmail,
          password: devUser.password,
        },
      })

      adminUser = adminLogin.user!
      publicUser = publicLogin.user!
    })

    beforeEach(async () => {
      lockedDocument = await payload.create({
        collection: lockedDocumentsSlug,
        data: {
          document: {
            relationTo: slug,
            value: post1.id,
          },
          user: {
            relationTo: 'users',
            value: adminUser.id,
          },
        },
      })
    })

    afterEach(async () => {
      await payload.delete({
        id: lockedDocument.id,
        collection: lockedDocumentsSlug,
      })
    })

    it('should return locked documents to users of the admin user collection', async () => {
      const { docs } = await payload.find({
        collection: lockedDocumentsSlug,
        overrideAccess: false,
        user: adminUser,
      })

      expect(docs.map(({ id }) => id)).toContain(lockedDocument.id)
    })

    it('should not return locked documents to users of other auth collections', async () => {
      await expect(
        payload.find({
          collection: lockedDocumentsSlug,
          overrideAccess: false,
          user: publicUser,
        }),
      ).rejects.toThrow(Forbidden)
    })

    it('should not allow users of other auth collections to delete locked documents', async () => {
      await expect(
        payload.delete({
          id: lockedDocument.id,
          collection: lockedDocumentsSlug,
          overrideAccess: false,
          user: publicUser,
        }),
      ).rejects.toThrow(Forbidden)
    })
  })
})

async function createDoc<TSlug extends CollectionSlug = 'posts'>(
  data: RequiredDataFromCollectionSlug<TSlug>,
  overrideSlug?: TSlug,
  options?: Partial<Parameters<Payload['create']>[0]>,
): Promise<DataFromCollectionSlug<TSlug>> {
  // @ts-expect-error
  return await payload.create({
    ...options,
    collection: overrideSlug ?? slug,
    // @ts-expect-error
    data: data ?? {},
  })
}
