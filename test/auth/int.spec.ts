import type { DrizzleAdapter } from '@payloadcms/drizzle'
import type {
  BasePayload,
  EmailFieldValidation,
  FieldAffectingData,
  Payload,
  SanitizedConfig,
  User,
} from 'payload'

import crypto from 'crypto'
import { jwtDecode } from 'jwt-decode'
import {
  createPayloadRequest,
  Forbidden,
  getFieldsToSign,
  refreshOperation,
  rotateSecret,
  traverseFields,
} from 'payload'
import { email as emailValidation } from 'payload/shared'
import { v4 as uuid } from 'uuid'
import { expect, vitest } from 'vitest'

import type { RESTClient } from '../__helpers/shared/RESTClient.js'

// eslint-disable-next-line payload/no-relative-monorepo-imports
import { transformForWrite } from '../../packages/drizzle/src/transform/write/index.js'
// eslint-disable-next-line payload/no-relative-monorepo-imports
import { traverseFields as traverseDrizzleFields } from '../../packages/drizzle/src/transform/write/traverseFields.js'
import { test } from '../__helpers/int/vitest.js'
import { devUser } from '../credentials.js'
import {
  apiKeysSlug,
  namedSaveToJWTValue,
  partialDisableLocalStrategiesSlug,
  passwordCustomValidateSlug,
  passwordMinLengthSlug,
  preferencesSlug,
  publicUsersSlug,
  rotateSecretLoginSlug,
  rotateSecretOldSecret,
  rotateSecretSecondarySlug,
  rotateSecretSlug,
  saveToJWTKey,
  slug,
} from './shared.js'

const { email, password } = devUser

test.suite('Auth', { config: './config.ts', resetBetweenTests: false }, () => {
  test.describe('Preference updates', () => {
    const key = 'display-settings'
    const createdUserIDs: (number | string)[] = []
    const createdPreferenceIDs: (number | string)[] = []
    let owner: User
    let otherUser: User
    let ownerPreferenceID: number | string
    let otherPreferenceID: number | string
    let ownerToken: string

    test.beforeAll(async ({ payloadInstance: payload }) => {
      const firstUser = await payload.create({
        collection: slug,
        data: { email: 'preferences-owner@example.com', password },
        overrideAccess: true,
      })
      createdUserIDs.push(firstUser.id)
      owner = { ...firstUser, collection: slug }

      const secondUser = await payload.create({
        collection: slug,
        data: { email: 'preferences-other@example.com', password },
        overrideAccess: true,
      })
      createdUserIDs.push(secondUser.id)
      otherUser = { ...secondUser, collection: slug }

      const login = await payload.login({
        collection: slug,
        data: { email: firstUser.email, password },
        overrideAccess: true,
      })
      ownerToken = login.token!
    })

    test.beforeEach(async ({ payloadInstance: payload }) => {
      for (const user of [owner, otherUser]) {
        const preference = await payload.create({
          collection: preferencesSlug,
          data: { key, value: { theme: 'light' } },
          overrideAccess: true,
          user,
        })
        createdPreferenceIDs.push(preference.id)
      }
      ;[ownerPreferenceID, otherPreferenceID] = createdPreferenceIDs
    })

    test.afterEach(async ({ payloadInstance: payload }) => {
      for (const id of createdPreferenceIDs) {
        await payload.delete({ id, collection: preferencesSlug, overrideAccess: true })
      }
      createdPreferenceIDs.length = 0
    })

    test.afterAll(async ({ payloadInstance: payload }) => {
      for (const id of createdUserIDs) {
        await payload.delete({ id, collection: slug, overrideAccess: true })
      }
    })

    test('should update an owned preference by ID', async ({ restClient }) => {
      const response = await restClient.PATCH(`/${preferencesSlug}/${ownerPreferenceID}`, {
        body: JSON.stringify({ value: { theme: 'dark' } }),
        headers: { Authorization: `JWT ${ownerToken}` },
      })
      const result = await response.json()

      expect(response.status).toBe(200)
      expect(result.doc.id).toBe(ownerPreferenceID)
      expect(result.doc.value).toEqual({ theme: 'dark' })
    })

    test('should not update or return another user preference by ID', async ({
      payload,
      restClient,
    }) => {
      const response = await restClient.PATCH(`/${preferencesSlug}/${otherPreferenceID}`, {
        body: JSON.stringify({ value: { theme: 'dark' } }),
        headers: { Authorization: `JWT ${ownerToken}` },
      })
      const result = await response.json()
      const unchanged = await payload.findByID({
        id: otherPreferenceID,
        collection: preferencesSlug,
        depth: 0,
        overrideAccess: true,
      })

      expect(response.status).toBe(403)
      expect(result.doc).toBeUndefined()
      expect(unchanged.value).toEqual({ theme: 'light' })
      expect(unchanged.user).toEqual({ relationTo: slug, value: otherUser.id })
    })

    test('should only update and return owned preferences in a bulk update', async ({
      payload,
      restClient,
    }) => {
      const response = await restClient.PATCH(`/${preferencesSlug}`, {
        body: JSON.stringify({ value: { theme: 'dark' } }),
        headers: { Authorization: `JWT ${ownerToken}` },
        query: { where: { key: { equals: key } } },
      })
      const result = await response.json()
      const unchanged = await payload.findByID({
        id: otherPreferenceID,
        collection: preferencesSlug,
        depth: 0,
        overrideAccess: true,
      })

      expect(response.status).toBe(200)
      expect(result.errors).toEqual([])
      expect(result.docs).toHaveLength(1)
      expect(result.docs[0].id).toBe(ownerPreferenceID)
      expect(result.docs[0].value).toEqual({ theme: 'dark' })
      expect(unchanged.value).toEqual({ theme: 'light' })
      expect(unchanged.user).toEqual({ relationTo: slug, value: otherUser.id })
    })
  })

  test.describe('GraphQL - admin user', () => {
    let token
    let user
    test.beforeAll(async ({ restClientInstance: restClient }) => {
      const { data } = await restClient
        .GRAPHQL_POST({
          body: JSON.stringify({
            query: `mutation {
            loginUser(email: "${devUser.email}", password: "${devUser.password}") {
              token
              user {
                  id
                  email
              }
            }
          }`,
          }),
        })
        .then((res) => res.json())

      user = data.loginUser.user
      token = data.loginUser.token
    })

    test('should login', () => {
      expect(user.id).toBeDefined()
      expect(user.email).toEqual(devUser.email)
      expect(token).toBeDefined()
    })

    test('should have fields saved to JWT', () => {
      const decoded = jwtDecode<User>(token)
      const protectedHeader = jwtDecode<{ authVersion?: unknown }>(token, { header: true })
      const { collection, email: jwtEmail, exp, iat, roles } = decoded

      expect(jwtEmail).toBeDefined()
      expect(collection).toEqual('users')
      expect(Array.isArray(roles)).toBeTruthy()
      expect(protectedHeader.authVersion).toBe(1)
      expect(iat).toBeDefined()
      expect(exp).toBeDefined()
    })

    test('should not expose strategy on the GraphQL me result', async ({ restClient }) => {
      const result = await restClient
        .GRAPHQL_POST({
          body: JSON.stringify({
            query: `query {
              meUser {
                strategy
              }
            }`,
          }),
          headers: {
            Authorization: `JWT ${token}`,
          },
        })
        .then((res) => res.json())

      expect(result.errors[0].message).toContain('Cannot query field "strategy" on type "usersMe"')
    })

    test('should expose strategy on the GraphQL me user', async ({ restClient }) => {
      const result = await restClient
        .GRAPHQL_POST({
          body: JSON.stringify({
            query: `query {
              meUser {
                user {
                  _strategy
                }
              }
            }`,
          }),
          headers: {
            Authorization: `JWT ${token}`,
          },
        })
        .then((res) => res.json())

      expect(result.data.meUser.user._strategy).toBe('local-jwt')
    })

    test('should not expose strategy on the GraphQL refresh token result', async ({
      restClient,
    }) => {
      const result = await restClient
        .GRAPHQL_POST({
          body: JSON.stringify({
            query: `mutation {
              refreshTokenUser {
                strategy
              }
            }`,
          }),
          headers: {
            Authorization: `JWT ${token}`,
          },
        })
        .then((res) => res.json())

      expect(result.errors[0].message).toContain(
        'Cannot query field "strategy" on type "usersRefreshedUser"',
      )
    })

    test('should expose strategy on the GraphQL refresh token user', async ({ restClient }) => {
      const result = await restClient
        .GRAPHQL_POST({
          body: JSON.stringify({
            query: `mutation {
              refreshTokenUser {
                user {
                  _strategy
                }
              }
            }`,
          }),
          headers: {
            Authorization: `JWT ${token}`,
          },
        })
        .then((res) => res.json())

      expect(result.data.refreshTokenUser.user._strategy).toBe('local-jwt')
    })
  })

  test.describe('REST - admin user', () => {
    test.describe('password hashes', () => {
      const createdUserIDs: Array<number | string> = []

      test.afterEach(async ({ payload }) => {
        for (const id of createdUserIDs) {
          await payload.delete({ id, collection: slug, overrideAccess: true })
        }
        createdUserIDs.length = 0
      })

      test('should update an existing password hash after login', async ({ payload }) => {
        const testEmail = 'existing-password-hash@example.com'
        const testPassword = 'test-password'
        const existingSalt = crypto.randomBytes(32).toString('hex')
        const existingHash = crypto
          .pbkdf2Sync(testPassword, existingSalt, 25000, 512, 'sha256')
          .toString('hex')
        const user = await payload.create({
          collection: slug,
          data: {
            email: testEmail,
            password: testPassword,
          },
          overrideAccess: true,
        })
        createdUserIDs.push(user.id)

        await payload.db.updateOne({
          id: user.id,
          collection: slug,
          data: {
            hash: existingHash,
            salt: existingSalt,
          },
        })

        await payload.login({
          collection: slug,
          data: {
            email: testEmail,
            password: testPassword,
          },
          overrideAccess: true,
        })

        const updatedUser = await payload.db.findOne({
          collection: slug,
          select: {
            hash: true,
            salt: true,
          },
          where: {
            id: { equals: user.id },
          },
        })

        expect(updatedUser?.hash).not.toBe(existingHash)
        expect(updatedUser?.hash).toMatch(/^pbkdf2-sha256-v1:[a-f0-9]{64}$/)
        expect(updatedUser?.salt).not.toBe(existingSalt)
      })

      test('should rehash a 100k password hash to 600k after login', async ({ payload }) => {
        const testEmail = '100k-password-hash@example.com'
        const testPassword = 'test-password'
        const existingSalt = crypto.randomBytes(32).toString('hex')
        const existingHash = `pbkdf2-sha256-100k-v1:${crypto
          .pbkdf2Sync(testPassword, existingSalt, 100000, 32, 'sha256')
          .toString('hex')}`
        const user = await payload.create({
          collection: slug,
          data: {
            email: testEmail,
            password: testPassword,
          },
          overrideAccess: true,
        })
        createdUserIDs.push(user.id)

        await payload.db.updateOne({
          id: user.id,
          collection: slug,
          data: {
            hash: existingHash,
            salt: existingSalt,
          },
        })

        await payload.login({
          collection: slug,
          data: {
            email: testEmail,
            password: testPassword,
          },
          overrideAccess: true,
        })

        const updatedUser = await payload.db.findOne({
          collection: slug,
          select: {
            hash: true,
          },
          where: {
            id: { equals: user.id },
          },
        })

        expect(updatedUser?.hash).toMatch(/^pbkdf2-sha256-v1:[a-f0-9]{64}$/)
      })

      test('should preserve a password changed during login', async ({ payload }) => {
        const testEmail = 'password-change-during-login@example.com'
        const testPassword = 'test-password'
        const changedPassword = 'changed-password'
        const existingSalt = crypto.randomBytes(32).toString('hex')
        const existingHash = crypto
          .pbkdf2Sync(testPassword, existingSalt, 25000, 512, 'sha256')
          .toString('hex')
        const changedSalt = crypto.randomBytes(32).toString('hex')
        const changedHash = `pbkdf2-sha256-v1:${crypto
          .pbkdf2Sync(changedPassword, changedSalt, 600000, 32, 'sha256')
          .toString('hex')}`
        const user = await payload.create({
          collection: slug,
          data: {
            email: testEmail,
            password: testPassword,
          },
          overrideAccess: true,
        })
        createdUserIDs.push(user.id)

        await payload.db.updateOne({
          id: user.id,
          collection: slug,
          data: {
            hash: existingHash,
            salt: existingSalt,
          },
        })

        const collectionConfig = payload.config.collections.find(
          ({ slug: collectionSlug }) => collectionSlug === slug,
        )!
        const maxLoginAttempts = collectionConfig.auth.maxLoginAttempts
        const originalUpdateOne = payload.db.updateOne
        let shouldChangePassword = true

        collectionConfig.auth.maxLoginAttempts = 0
        payload.db.updateOne = async (args) => {
          if (
            shouldChangePassword &&
            args.collection === slug &&
            typeof args.data.hash === 'string' &&
            args.data.hash.startsWith('pbkdf2-sha256-v1:')
          ) {
            shouldChangePassword = false
            // Shares the login transaction so this write is not blocked by its row lock
            await originalUpdateOne.call(payload.db, {
              id: user.id,
              collection: slug,
              data: {
                hash: changedHash,
                salt: changedSalt,
              },
              req: args.req,
            })
          }

          return originalUpdateOne.call(payload.db, args)
        }

        try {
          await payload.login({
            collection: slug,
            data: {
              email: testEmail,
              password: testPassword,
            },
            overrideAccess: true,
          })
        } finally {
          payload.db.updateOne = originalUpdateOne
          collectionConfig.auth.maxLoginAttempts = maxLoginAttempts
        }

        const updatedUser = await payload.db.findOne({
          collection: slug,
          select: {
            hash: true,
            salt: true,
          },
          where: {
            id: { equals: user.id },
          },
        })

        expect(updatedUser?.hash).toBe(changedHash)
        expect(updatedUser?.salt).toBe(changedSalt)
      })

      test.runIf(process.env.PAYLOAD_DATABASE === 'sqlite')(
        'should preserve a password changed after updating an existing hash',
        async ({ payload }) => {
          const testEmail = 'password-change-after-hash-update@example.com'
          const testPassword = 'test-password'
          const changedPassword = 'changed-password'
          const existingSalt = crypto.randomBytes(32).toString('hex')
          const existingHash = crypto
            .pbkdf2Sync(testPassword, existingSalt, 25000, 512, 'sha256')
            .toString('hex')
          const changedSalt = crypto.randomBytes(32).toString('hex')
          const changedHash = `pbkdf2-sha256-v1:${crypto
            .pbkdf2Sync(changedPassword, changedSalt, 600000, 32, 'sha256')
            .toString('hex')}`
          const user = await payload.create({
            collection: slug,
            data: {
              email: testEmail,
              password: testPassword,
            },
            overrideAccess: true,
          })
          createdUserIDs.push(user.id)

          await payload.db.updateOne({
            id: user.id,
            collection: slug,
            data: {
              hash: existingHash,
              salt: existingSalt,
            },
          })

          const originalUpdateOne = payload.db.updateOne
          let shouldChangePassword = true

          payload.db.updateOne = async (args) => {
            const updatedDoc = await originalUpdateOne.call(payload.db, args)

            if (
              shouldChangePassword &&
              args.collection === slug &&
              typeof args.data.hash === 'string' &&
              args.data.hash.startsWith('pbkdf2-sha256-v1:') &&
              'where' in args
            ) {
              shouldChangePassword = false
              await originalUpdateOne.call(payload.db, {
                id: user.id,
                collection: slug,
                data: {
                  hash: changedHash,
                  salt: changedSalt,
                },
              })
            }

            return updatedDoc
          }

          try {
            await payload.login({
              collection: slug,
              data: {
                email: testEmail,
                password: testPassword,
              },
              overrideAccess: true,
            })
          } finally {
            payload.db.updateOne = originalUpdateOne
          }

          const updatedUser = await payload.db.findOne({
            collection: slug,
            select: {
              hash: true,
              salt: true,
            },
            where: {
              id: { equals: user.id },
            },
          })

          expect(updatedUser?.hash).toBe(changedHash)
          expect(updatedUser?.salt).toBe(changedSalt)
        },
      )

      test('should update an existing password hash when the password is shorter than required', async ({
        payload,
      }) => {
        const testEmail = 'short-existing-password@example.com'
        const testPassword = 'a'
        const existingSalt = crypto.randomBytes(32).toString('hex')
        const existingHash = crypto
          .pbkdf2Sync(testPassword, existingSalt, 25000, 512, 'sha256')
          .toString('hex')
        const user = await payload.create({
          collection: slug,
          data: {
            email: testEmail,
            password: 'test-password',
          },
          overrideAccess: true,
        })
        createdUserIDs.push(user.id)

        await payload.db.updateOne({
          id: user.id,
          collection: slug,
          data: {
            hash: existingHash,
            salt: existingSalt,
          },
        })

        await payload.login({
          collection: slug,
          data: {
            email: testEmail,
            password: testPassword,
          },
          overrideAccess: true,
        })

        const updatedUser = await payload.db.findOne({
          collection: slug,
          select: {
            hash: true,
            salt: true,
          },
          where: {
            id: { equals: user.id },
          },
        })

        expect(updatedUser?.hash).toMatch(/^pbkdf2-sha256-v1:[a-f0-9]{64}$/)
        expect(updatedUser?.salt).not.toBe(existingSalt)
      })
    })

    test('should prevent registering a new first user', async ({ restClient }) => {
      const response = await restClient.POST(`/${slug}/first-register`, {
        body: JSON.stringify({
          'confirm-password': password,
          email,
          password,
        }),
      })

      expect(response.status).toBe(403)
    })

    test('should handle constrained dotted data', ({ payload }) => {
      const marker = 'constrainedTraversalMarker'
      const inheritedMarker = 'constrainedInheritedTraversal'
      const inheritedTarget = Object.prototype.toString as unknown as Record<string, unknown>
      const originalDescriptor = Object.getOwnPropertyDescriptor(Object.prototype, marker)
      const originalInheritedDescriptor = Object.getOwnPropertyDescriptor(
        inheritedTarget,
        inheritedMarker,
      )
      const createConstrainedData = (): Record<string, unknown> =>
        JSON.parse(`{
          "__proto__": {},
          "constructor": {},
          "prototype": {},
          "__proto__.${marker}": "local",
          "constructor.value": "local",
          "prototype.value": "local",
          "toString.${inheritedMarker}": "local"
        }`) as Record<string, unknown>
      const sharedData = createConstrainedData()
      const drizzleData = createConstrainedData()
      let processStateChanged = false

      try {
        traverseFields({ fields: [], fillEmpty: false, ref: sharedData })
        const rowToInsert = transformForWrite({
          adapter: payload.db,
          data: drizzleData,
          fields: [],
          tableName: 'session_users',
        })

        expect(drizzleData).toEqual(createConstrainedData())

        // Inspect dotted-key expansion directly because transformForWrite preserves its input.
        traverseDrizzleFields({
          ...rowToInsert,
          adapter: payload.db as DrizzleAdapter,
          baseTableName: 'session_users',
          columnPrefix: '',
          data: drizzleData,
          fieldPrefix: '',
          fields: [],
          parentIsLocalized: false,
          parentTableName: 'session_users',
          path: '',
        })
        processStateChanged =
          Object.hasOwn(Object.prototype, marker) || Object.hasOwn(inheritedTarget, inheritedMarker)
      } finally {
        if (originalDescriptor) {
          Object.defineProperty(Object.prototype, marker, originalDescriptor)
        } else {
          delete (Object.prototype as Record<string, unknown>)[marker]
        }
        if (originalInheritedDescriptor) {
          Object.defineProperty(inheritedTarget, inheritedMarker, originalInheritedDescriptor)
        } else {
          delete inheritedTarget[inheritedMarker]
        }
      }

      expect(processStateChanged).toBe(false)
      expect(Object.getOwnPropertyDescriptor(Object.prototype, marker)).toEqual(originalDescriptor)
      expect(Object.getOwnPropertyDescriptor(inheritedTarget, inheritedMarker)).toEqual(
        originalInheritedDescriptor,
      )

      for (const data of [sharedData, drizzleData]) {
        expect(data['__proto__']).not.toHaveProperty(marker)
        expect(data['constructor']).toHaveProperty('value', 'local')
        expect(data['prototype']).toHaveProperty('value', 'local')
        expect(Object.hasOwn(data, 'toString')).toBe(true)
        expect(data['toString']).toHaveProperty(inheritedMarker, 'local')
      }
    })

    test('should login a user successfully', async ({ restClient }) => {
      const response = await restClient.POST(`/${slug}/login`, {
        body: JSON.stringify({
          email,
          password,
        }),
      })

      const data = await response.json()

      expect(response.status).toBe(200)
      expect(data.user).toBeDefined()
      expect(data.user.collection).toBe(slug)
      expect(data.user._strategy).toBeDefined()
      expect(data.token).toBeDefined()
    })

    test('should say which browser a login session is from', async ({ payload, restClient }) => {
      const response = await restClient.POST(`/${slug}/login`, {
        body: JSON.stringify({ email, password }),
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36',
        },
      })
      const { user } = await response.json()

      const { sessions } = await payload.findByID({
        id: user.id,
        collection: slug,
        overrideAccess: true,
      })

      expect(sessions?.at(-1)).toMatchObject({ type: 'login', label: 'Chrome on macOS' })
    })

    test('should return a user with read access from the login operation', async ({
      payload,
      restClient,
    }) => {
      const testEmail = `login-field-access-${uuid()}@example.com`
      const user = await payload.create({
        collection: slug,
        data: {
          email: testEmail,
          password,
          restrictedField: 'restricted value',
          roles: ['editor'],
        } as any,
        overrideAccess: true,
      })

      try {
        const response = await restClient.POST(`/${slug}/login`, {
          body: JSON.stringify({ email: testEmail, password }),
        })
        const authenticated = await response.json()

        expect(response.status).toBe(200)
        expect(authenticated.user.id).toBe(user.id)
        expect(authenticated.user).not.toHaveProperty('restrictedField')
      } finally {
        await payload.delete({ id: user.id, collection: slug, overrideAccess: true })
      }
    })

    test('should not lose data if login throws', async ({ payload, restClient }) => {
      const testEmail = 'transaction-rollback-test@example.com'
      const testPassword = 'test123'
      const originalArrayData = [{ info: 'original-value-1' }, { info: 'original-value-2' }]

      const testUser = await payload.create({
        collection: slug,
        data: {
          email: testEmail,
          loginMetadata: originalArrayData,
          password: testPassword,
          roles: ['user'],
        },
        overrideAccess: true,
      })

      const userBefore: any = await payload.findByID({
        id: testUser.id,
        collection: slug,
        overrideAccess: true,
      })
      const sessionCountBefore = userBefore.sessions?.length || 0

      const originalHooks = payload.config.collections.find((c) => c.slug === slug)?.hooks
        ?.beforeLogin
      const throwingHook = () => {
        throw new Error('Simulated failure after session added')
      }

      const collection = payload.config.collections.find((c) => c.slug === slug)
      if (collection) {
        collection.hooks = collection.hooks || {}
        collection.hooks.beforeLogin = [throwingHook]
      }

      const res = await restClient.POST(`/${slug}/login`, {
        body: JSON.stringify({
          email: testEmail,
          password: testPassword,
        }),
      })
      const data: any = await res.json()
      expect(data.errors).toHaveLength(1)

      // Restore original hooks
      if (collection) {
        if (originalHooks) {
          collection.hooks.beforeLogin = originalHooks
        } else if (collection.hooks) {
          collection.hooks.beforeLogin = []
        }
      }

      const userAfter: any = await payload.findByID({
        id: testUser.id,
        collection: slug,
        overrideAccess: true,
      })

      expect(userAfter.loginMetadata).toHaveLength(2)
      expect(userAfter.loginMetadata).toMatchObject(originalArrayData)

      const sessionCountAfter = userAfter.sessions?.length || 0
      expect(sessionCountAfter).toBe(sessionCountBefore)

      // Clean up
      await payload.delete({
        id: testUser.id,
        collection: slug,
        overrideAccess: true,
      })
    })

    test.describe('logged in', () => {
      let token: string | undefined
      let loggedInUser: undefined | User

      test.beforeAll(async ({ restClientInstance: restClient }) => {
        const response = await restClient.POST(`/${slug}/login`, {
          body: JSON.stringify({
            email,
            password,
          }),
        })

        const data = await response.json()
        token = data.token
        loggedInUser = data.user
      })

      test('should allow a user to change password without returning password', async ({
        payload,
        restClient,
      }) => {
        const result = await payload.update({
          id: loggedInUser.id,
          collection: slug,
          data: {
            password: 'test',
          },
          overrideAccess: true,
        })

        expect(result.id).toStrictEqual(loggedInUser.id)
        expect(result.password).toBeUndefined()

        const reLogin = await restClient.POST(`/${slug}/login`, {
          body: JSON.stringify({
            email,
            password: 'test',
          }),
        })
        const reLoginData = await reLogin.json()
        token = reLoginData.token
        loggedInUser = reLoginData.user
      })

      test('should return strategy only on the /me user', async ({ restClient }) => {
        const response = await restClient.GET(`/${slug}/me`, {
          headers: {
            Authorization: `JWT ${token}`,
          },
        })

        const data = await response.json()

        expect(data).not.toHaveProperty('strategy')
        expect(typeof data.exp).toBe('number')
        expect(response.status).toBe(200)
        expect(data.user.email).toBeDefined()
        expect(data.user._strategy).toBe('local-jwt')
      })

      test('should have fields saved to JWT', () => {
        const decoded = jwtDecode<User>(token)
        const {
          collection,
          email: jwtEmail,
          exp,
          iat,
          roles,
          [saveToJWTKey]: customJWTPropertyKey,
          tabLiftedSaveToJWT,
          unnamedTabSaveToJWTFalse,
          'x-lifted-from-group': liftedFromGroup,
          'x-tab-field': unnamedTabSaveToJWTString,
        } = decoded

        const group = decoded['x-group'] as Record<string, unknown>
        const tab = decoded.saveToJWTTab as Record<string, unknown>
        const tabString = decoded['tab-test'] as Record<string, unknown>

        expect(jwtEmail).toBeDefined()
        expect(collection).toEqual('users')
        expect(collection).toEqual('users')
        expect(Array.isArray(roles)).toBeTruthy()
        // 'x-custom-jwt-property-name': 'namedSaveToJWT value'
        expect(customJWTPropertyKey).toEqual(namedSaveToJWTValue)
        expect(group).toBeDefined()
        expect(group['x-test']).toEqual('nested property')
        expect(group.saveToJWTFalse).toBeUndefined()
        expect(liftedFromGroup).toEqual('lifted from group')
        expect(tabLiftedSaveToJWT).toEqual('lifted from unnamed tab')
        expect(tab['x-field']).toEqual('yes')
        expect(tabString.includedByDefault).toEqual('yes')
        expect(unnamedTabSaveToJWTString).toEqual('text')
        expect(unnamedTabSaveToJWTFalse).toBeUndefined()
        expect(iat).toBeDefined()
        expect(exp).toBeDefined()
      })

      test('should not crash when building JWT for user with missing group/tab fields', ({
        payload,
      }) => {
        const collectionConfig = payload.collections[slug].config

        // Simulate a user document that was created before group/tab fields were added.
        // Without the fix, getFieldsToSign would crash with:
        // "TypeError: Cannot read properties of undefined (reading 'saveToJWTString')"
        // when trying to traverse into groupSaveToJWT.saveToJWTString
        const userWithMissingFields = {
          id: '123',
          email: 'test@example.com',
          roles: ['user'],
          // Missing fields: group, groupSaveToJWT, saveToJWTTab, tabSaveToJWTString
        }

        expect(() => {
          getFieldsToSign({
            collectionConfig,
            email: userWithMissingFields.email,
            user: userWithMissingFields as any,
          })
        }).not.toThrow()

        const result = getFieldsToSign({
          collectionConfig,
          email: userWithMissingFields.email,
          user: userWithMissingFields as any,
        })

        expect(result.id).toBe(userWithMissingFields.id)
        expect(result.email).toBe(userWithMissingFields.email)
        expect(result.collection).toBe(slug)
      })

      test('should allow authentication with an API key with useAPIKey', async ({
        payload,
        restClient,
      }) => {
        const apiKey = '0123456789ABCDEFGH'

        const user = await payload.create({
          collection: slug,
          data: {
            apiKey,
            email: 'dev@example.com',
            password: 'test',
          },
          overrideAccess: true,
        })

        const response = await restClient.GET(`/${slug}/me`, {
          headers: {
            Authorization: `${slug} API-Key ${apiKey}`,
          },
        })

        const data = await response.json()

        expect(response.status).toBe(200)
        expect(data.user.id).toStrictEqual(user.id)
        expect(data.user.email).toBeDefined()
        expect(data.user).not.toHaveProperty('apiKey')
      })

      test('should refresh a token and reset its expiration', async ({ restClient }) => {
        const response = await restClient.POST(`/${slug}/refresh-token`, {
          headers: {
            Authorization: `JWT ${token}`,
          },
        })

        const data = await response.json()

        expect(response.status).toBe(200)
        expect(data.refreshedToken).toBeDefined()
      })

      test('should return strategy only on the /refresh-token user', async ({ restClient }) => {
        const response = await restClient.POST(`/${slug}/refresh-token`, {
          headers: {
            Authorization: `JWT ${token}`,
          },
        })

        const data = await response.json()

        expect(response.status).toBe(200)
        expect(data).not.toHaveProperty('strategy')
        expect(data.user._strategy).toBe('local-jwt')
      })

      test('should refresh a token and receive an up-to-date user', async ({
        payload,
        restClient,
      }) => {
        expect(loggedInUser?.custom).toBe('Hello, world!')

        await payload.update({
          id: loggedInUser?.id || '',
          collection: slug,
          data: {
            custom: 'Goodbye, world!',
          },
          overrideAccess: true,
        })

        const response = await restClient.POST(`/${slug}/refresh-token`, {
          headers: {
            Authorization: `JWT ${token}`,
          },
        })

        const data = await response.json()

        expect(response.status).toBe(200)
        expect(data.user.custom).toBe('Goodbye, world!')
      })

      test('keeps apiKey encrypted in DB after refresh operation', async ({
        payload,
        restClient,
      }) => {
        const apiKey = '987e6543-e21b-12d3-a456-426614174999'
        const user = await payload.create({
          collection: slug,
          data: { apiKey, email: 'user@example.com', password: 'Password123' },
          overrideAccess: true,
        })
        const { token } = await payload.login({
          collection: 'users',
          data: { email: 'user@example.com', password: 'Password123' },
          overrideAccess: true,
        })
        await restClient.POST('/users/refresh-token', {
          headers: { Authorization: `JWT ${token}` },
        })
        const raw = await payload.db.findOne<any>({
          collection: 'users',
          req: { locale: 'en' } as any,
          where: { id: { equals: user.id } },
        })
        expect(raw?.apiKey).not.toContain('-') // still ciphertext
      })

      test('omits apiKey after refresh', async ({ payload, restClient }) => {
        const { token } = await payload.login({
          collection: 'users',
          data: { email: 'user@example.com', password: 'Password123' },
          overrideAccess: true,
        })

        const res = await restClient
          .POST('/users/refresh-token', {
            headers: { Authorization: `JWT ${token}` },
          })
          .then((r) => r.json())

        expect(res.user).not.toHaveProperty('apiKey')
      })

      test('should allow a user to be created', async ({ restClient }) => {
        const response = await restClient.POST(`/${slug}`, {
          body: JSON.stringify({
            email: 'name@test.com',
            password,
            roles: ['editor'],
          }),
          headers: {
            Authorization: `JWT ${token}`,
          },
        })

        const data = await response.json()

        expect(response.status).toBe(201)
        expect(data).toHaveProperty('message')
        expect(data).toHaveProperty('doc')

        const { doc } = data

        expect(doc).toHaveProperty('email')
        expect(doc).toHaveProperty('createdAt')
        expect(doc).toHaveProperty('roles')
      })

      test('should allow verification of a user', async ({ payload, restClient }) => {
        const emailToVerify = 'verify@me.com'
        const response = await restClient.POST(`/${publicUsersSlug}`, {
          body: JSON.stringify({
            email: emailToVerify,
            password,
            roles: ['editor'],
          }),
          headers: {
            Authorization: `JWT ${token}`,
          },
        })

        expect(response.status).toBe(201)

        const userResult = await payload.find({
          collection: publicUsersSlug,
          limit: 1,
          overrideAccess: true,
          showHiddenFields: true,
          where: {
            email: {
              equals: emailToVerify,
            },
          },
        })

        const { _verificationToken, _verified } = userResult.docs[0]

        expect(_verified).toBe(false)
        expect(_verificationToken).toBeDefined()

        const verificationResponse = await restClient.POST(
          `/${publicUsersSlug}/verify/${_verificationToken}`,
        )

        expect(verificationResponse.status).toBe(200)

        const afterVerifyResult = await payload.find({
          collection: publicUsersSlug,
          limit: 1,
          overrideAccess: true,
          showHiddenFields: true,
          where: {
            email: {
              equals: emailToVerify,
            },
          },
        })

        const { _verificationToken: afterToken, _verified: afterVerified } =
          afterVerifyResult.docs[0]
        expect(afterVerified).toBe(true)
        expect(afterToken).toBeNull()
      })

      test.describe('refresh collection identity', () => {
        let alternateUserID: number | string | undefined
        let createdAlternateUser = false

        test.beforeAll(async ({ payloadInstance }) => {
          payloadInstance.db.allowIDOnCreate = true
          payloadInstance.config.db.allowIDOnCreate = true

          // On SQL adapters the admin user's integer ID can already be taken in
          // publicUsers by an earlier test, so reuse that row instead of colliding.
          const existingAlternateUser = await payloadInstance.findByID({
            id: loggedInUser!.id,
            collection: publicUsersSlug,
            disableErrors: true,
            overrideAccess: true,
          })

          if (existingAlternateUser) {
            alternateUserID = existingAlternateUser.id
          } else {
            const alternateUser = await payloadInstance.create({
              collection: publicUsersSlug,
              data: {
                id: loggedInUser!.id,
                email: 'refresh-collection@example.com',
                password,
              },
              overrideAccess: true,
            })

            alternateUserID = alternateUser.id
            createdAlternateUser = true
          }
        })

        test.afterAll(async ({ payloadInstance }) => {
          if (createdAlternateUser && alternateUserID !== undefined) {
            await payloadInstance
              .delete({ id: alternateUserID, collection: publicUsersSlug, overrideAccess: true })
              .catch(() => {})
          }

          payloadInstance.db.allowIDOnCreate = false
          payloadInstance.config.db.allowIDOnCreate = false
        })

        test('should create the alternate user with the same ID as the logged-in user', () => {
          expect(alternateUserID).toStrictEqual(loggedInUser!.id)
        })

        test('should not refresh through a different auth collection via REST', async ({
          restClient,
        }) => {
          const response = await restClient.POST(`/${publicUsersSlug}/refresh-token`, {
            headers: {
              Authorization: `JWT ${token}`,
            },
          })

          expect(response.status).toBe(403)
        })

        test('should not refresh through a different auth collection via GraphQL', async ({
          restClient,
        }) => {
          const response = await restClient.GRAPHQL_POST({
            body: JSON.stringify({
              query: `mutation {
                refreshTokenPublicUser {
                  refreshedToken
                }
              }`,
            }),
            headers: {
              Authorization: `JWT ${token}`,
            },
          })

          const result = await response.json()

          expect(result.data.refreshTokenPublicUser).toBeNull()
          expect(result.errors[0].extensions.statusCode).toBe(403)
        })

        test('should refresh through the authenticated collection via GraphQL', async ({
          restClient,
        }) => {
          const response = await restClient.GRAPHQL_POST({
            body: JSON.stringify({
              query: `mutation {
                refreshTokenUser {
                  refreshedToken
                }
              }`,
            }),
            headers: {
              Authorization: `JWT ${token}`,
            },
          })

          const result = await response.json()

          expect(result.errors).toBeUndefined()
          expect(result.data.refreshTokenUser.refreshedToken).toBeDefined()
        })
      })

      test.describe('User Preferences', () => {
        const key = 'test'
        const property = 'store'
        let data

        test.beforeAll(async ({ restClientInstance: restClient }) => {
          const response = await restClient.POST(`/payload-preferences/${key}`, {
            body: JSON.stringify({
              value: { property },
            }),
            headers: {
              Authorization: `JWT ${token}`,
            },
          })
          data = await response.json()
        })

        test('should create', () => {
          expect(data.doc.key).toStrictEqual(key)
          expect(data.doc.value.property).toStrictEqual(property)
        })

        test('should read', async ({ restClient }) => {
          const response = await restClient.GET(`/payload-preferences/${key}`, {
            headers: {
              Authorization: `JWT ${token}`,
            },
          })
          data = await response.json()
          expect(data.key).toStrictEqual(key)
          expect(data.value.property).toStrictEqual(property)
        })

        test('should update', async ({ payload, restClient }) => {
          const response = await restClient.POST(`/payload-preferences/${key}`, {
            body: JSON.stringify({
              value: { property: 'updated', property2: 'test' },
            }),
            headers: {
              Authorization: `JWT ${token}`,
            },
          })

          data = await response.json()

          const result = await payload.find({
            collection: 'payload-preferences',
            depth: 0,
            overrideAccess: true,
            where: {
              and: [
                {
                  key: { equals: key },
                },
                {
                  'user.relationTo': {
                    equals: 'users',
                  },
                },
                {
                  'user.value': {
                    equals: loggedInUser.id,
                  },
                },
              ],
            },
          })

          expect(data.doc.key).toStrictEqual(key)
          expect(data.doc.value.property).toStrictEqual('updated')
          expect(data.doc.value.property2).toStrictEqual('test')

          expect(result.docs).toHaveLength(1)
        })

        test('should only have one preference per user per key', async ({
          payload,
          restClient,
        }) => {
          await restClient.POST(`/payload-preferences/${key}`, {
            body: JSON.stringify({
              value: { property: 'test', property2: 'test' },
            }),
            headers: {
              Authorization: `JWT ${token}`,
            },
          })
          await restClient.POST(`/payload-preferences/${key}`, {
            body: JSON.stringify({
              value: { property: 'updated', property2: 'updated' },
            }),
            headers: {
              Authorization: `JWT ${token}`,
            },
          })

          const result = await payload.find({
            collection: 'payload-preferences',
            depth: 0,
            overrideAccess: true,
            where: {
              and: [
                {
                  key: { equals: key },
                },
                {
                  'user.relationTo': {
                    equals: 'users',
                  },
                },
                {
                  'user.value': {
                    equals: loggedInUser.id,
                  },
                },
              ],
            },
          })

          expect((result.docs[0]?.value as any)?.property).toStrictEqual('updated')
          expect((result.docs[0]?.value as any)?.property2).toStrictEqual('updated')

          expect(result.docs).toHaveLength(1)
        })

        test('should delete', async ({ payload, restClient }) => {
          const response = await restClient.DELETE(`/payload-preferences/${key}`, {
            headers: {
              Authorization: `JWT ${token}`,
            },
          })
          data = await response.json()

          const result = await payload.find({
            collection: 'payload-preferences',
            depth: 0,
            overrideAccess: true,
            where: {
              and: [
                {
                  key: { equals: key },
                },
                {
                  'user.relationTo': {
                    equals: 'users',
                  },
                },
                {
                  'user.value': {
                    equals: loggedInUser.id,
                  },
                },
              ],
            },
          })

          expect(result.docs).toHaveLength(0)
        })
      })

      test.describe('Cross-Collection Preference Isolation', () => {
        const adminKey = 'cross-collection-admin'
        const publicKey = 'cross-collection-public'
        let publicUserToken: string
        let publicUserId: number | string
        const createdIDs: (number | string)[] = []

        test.beforeAll(async ({ payloadInstance: payload, restClientInstance: restClient }) => {
          // Admin creates preference
          const adminPref = await restClient.POST(`/payload-preferences/${adminKey}`, {
            body: JSON.stringify({ value: { data: 'admin-sensitive' } }),
            headers: { Authorization: `JWT ${token}` },
          })
          createdIDs.push((await adminPref.json()).doc.id)

          // Create and verify public user
          const userRes = await restClient.POST(`/${publicUsersSlug}`, {
            body: JSON.stringify({ email: 'crosscollection@test.com', password: 'test123!' }),
            headers: { Authorization: `JWT ${token}` },
          })
          publicUserId = (await userRes.json()).doc.id

          const user = await payload.findByID({
            id: publicUserId,
            collection: publicUsersSlug,
            overrideAccess: true,
            showHiddenFields: true,
          })
          await restClient.POST(`/${publicUsersSlug}/verify/${(user as any)._verificationToken}`)

          // Login as public user
          const login = await restClient.POST(`/${publicUsersSlug}/login`, {
            body: JSON.stringify({ email: 'crosscollection@test.com', password: 'test123!' }),
          })
          publicUserToken = (await login.json()).token

          // Public user creates preference
          const publicPref = await restClient.POST(`/payload-preferences/${publicKey}`, {
            body: JSON.stringify({ value: { data: 'public-data' } }),
            headers: { Authorization: `JWT ${publicUserToken}` },
          })
          createdIDs.push((await publicPref.json()).doc.id)
        })

        test.afterAll(async ({ payloadInstance }) => {
          await Promise.all(
            createdIDs.map((id) =>
              payloadInstance
                .delete({ id, collection: 'payload-preferences', overrideAccess: true })
                .catch(() => {}),
            ),
          )
          if (publicUserId) {
            await payloadInstance
              .delete({ id: publicUserId, collection: publicUsersSlug, overrideAccess: true })
              .catch(() => {})
          }
        })

        test('should only return own preferences via REST find', async ({ restClient }) => {
          const res = await restClient.GET('/payload-preferences', {
            headers: { Authorization: `JWT ${publicUserToken}` },
          })
          const data: any = await res.json()

          expect(data.docs).toHaveLength(1)
          expect(data.docs[0].user.relationTo).toBe(publicUsersSlug)
          expect(data.docs.some((doc: any) => doc.user.relationTo === 'users')).toBe(false)
        })

        test('should not delete other collection preferences via REST', async ({
          payload,
          restClient,
        }) => {
          const before = await payload.find({
            collection: 'payload-preferences',
            overrideAccess: true,
            where: { 'user.relationTo': { equals: 'users' } },
          })
          expect(before.docs).toHaveLength(1)

          await restClient.DELETE(`/payload-preferences?where[key][equals]=${adminKey}`, {
            headers: { Authorization: `JWT ${publicUserToken}` },
          })

          const after = await payload.find({
            collection: 'payload-preferences',
            overrideAccess: true,
            where: { 'user.relationTo': { equals: 'users' } },
          })
          expect(after.docs).toHaveLength(1)
          expect((after.docs[0]?.value as any)?.data).toBe('admin-sensitive')
        })

        test('should isolate preferences by user ID and collection', async ({ payload }) => {
          const publicPrefs = await payload.find({
            collection: 'payload-preferences',
            overrideAccess: true,
            where: { 'user.relationTo': { equals: publicUsersSlug } },
          })
          expect(publicPrefs.docs).toHaveLength(1)

          const adminPrefs = await payload.find({
            collection: 'payload-preferences',
            overrideAccess: true,
            where: { 'user.relationTo': { equals: 'users' } },
          })
          expect(adminPrefs.docs).toHaveLength(1)
        })
      })

      test.describe('Account Locking', () => {
        const userEmail = 'lock@me.com'

        const tryLogin = async (
          success: boolean | undefined,
          { restClient }: { restClient: RESTClient },
        ) => {
          const res = await restClient.POST(`/${slug}/login`, {
            body: JSON.stringify(
              success
                ? {
                    email: userEmail,
                    password,
                  }
                : {
                    email: userEmail,
                    password: 'bad',
                  },
            ),
          })
          return await res.json()
        }

        test.beforeAll(async ({ restClientInstance: restClient }) => {
          const response = await restClient.POST(`/${slug}/login`, {
            body: JSON.stringify({
              email,
              password,
            }),
          })

          const data = await response.json()
          token = data.token

          // New user to lock
          await restClient.POST(`/${slug}`, {
            body: JSON.stringify({
              email: userEmail,
              password,
            }),
            headers: {
              Authorization: `JWT ${token}`,
            },
          })
        })

        test.beforeEach(async ({ payload }) => {
          await payload.db.updateOne({
            collection: slug,
            data: {
              lockUntil: null,
              loginAttempts: 0,
            },
            where: {
              email: {
                equals: userEmail,
              },
            },
          })
        })

        const lockedMessage = 'This user is locked due to having too many failed login attempts.'
        const incorrectMessage = 'The email or password provided is incorrect.'

        test('should lock the user after too many attempts', async ({ payload, restClient }) => {
          const user1 = await tryLogin(undefined, { restClient })
          const user2 = await tryLogin(undefined, { restClient })
          const user3 = await tryLogin(undefined, { restClient }) // Let it call multiple times, therefore the unlock condition has no bug.

          expect(user1.errors[0].message).toBe(incorrectMessage)
          expect(user2.errors[0].message).toBe(incorrectMessage)
          expect(user3.errors[0].message).toBe(lockedMessage)

          const userResult = await payload.find({
            collection: slug,
            limit: 1,
            overrideAccess: true,
            showHiddenFields: true,
            where: {
              email: {
                equals: userEmail,
              },
            },
          })

          const { lockUntil, loginAttempts } = userResult.docs[0]!

          expect(loginAttempts).toBe(2)
          expect(lockUntil).toBeDefined()

          const successfulLogin = await tryLogin(true, { restClient })
          expect(successfulLogin.errors?.[0].message).toBe(
            'This user is locked due to having too many failed login attempts.',
          )
        })

        test('should lock the user after too many parallel attempts', async ({
          payload,
          restClient,
        }) => {
          const tryLoginAttempts = 100
          const users = await Promise.allSettled(
            Array.from({ length: tryLoginAttempts }, () => tryLogin(undefined, { restClient })),
          )

          expect(users).toHaveLength(tryLoginAttempts)

          // Expect min. 8 locked message max. 2 incorrect messages.
          const lockedMessages = users.filter(
            (result) =>
              result.status === 'fulfilled' && result.value?.errors?.[0]?.message === lockedMessage,
          )
          const incorrectMessages = users.filter(
            (result) =>
              result.status === 'fulfilled' &&
              result.value?.errors?.[0]?.message === incorrectMessage,
          )

          const userResult = await payload.find({
            collection: slug,
            limit: 1,
            overrideAccess: true,
            showHiddenFields: true,
            where: {
              email: {
                equals: userEmail,
              },
            },
          })

          const { lockUntil, loginAttempts } = userResult.docs[0]!

          // loginAttempts does not have to be exactly the same amount of login attempts. If this ran sequentially, login attempts would stop
          // incrementing after maxLoginAttempts is reached. Since this is run in parallel, it can increment more than maxLoginAttempts, but it is not
          // expected to and can be less depending on the timing.
          expect(loginAttempts).toBeGreaterThan(3)
          expect(lockUntil).toBeDefined()

          expect(incorrectMessages.length).toBeLessThanOrEqual(2)
          expect(lockedMessages.length).toBeGreaterThanOrEqual(tryLoginAttempts - 2)

          const successfulLogin = await tryLogin(true, { restClient })

          expect(successfulLogin.errors?.[0].message).toBe(
            'This user is locked due to having too many failed login attempts.',
          )
        })

        test('ensure that login session expires if max login attempts is reached within narrow time-frame', async ({
          restClient,
        }) => {
          const tryLoginAttempts = 5

          // If there are 100 parallel login attempts, 99 incorrect and 1 correct one, we do not want the correct one to be able to consistently be able
          // to login successfully.
          const user = await tryLogin(true, { restClient })
          const firstMeResponse = await restClient.GET(`/${slug}/me`, {
            headers: {
              Authorization: `JWT ${user.token}`,
            },
          })

          expect(firstMeResponse.status).toBe(200)

          const firstMeData = await firstMeResponse.json()

          expect(firstMeData.token).toBeDefined()
          expect(firstMeData.user.email).toBeDefined()

          await Promise.allSettled(
            Array.from({ length: tryLoginAttempts }, () => tryLogin(undefined, { restClient })),
          )

          const secondMeResponse = await restClient.GET(`/${slug}/me`, {
            headers: {
              Authorization: `JWT ${user.token}`,
            },
          })

          expect(secondMeResponse.status).toBe(200)

          const secondMeData = await secondMeResponse.json()

          expect(secondMeData.user).toBeNull()
          expect(secondMeData.token).not.toBeDefined()
        })

        test('should unlock account once lockUntil period is over', async ({
          payload,
          restClient,
        }) => {
          // Lock user
          await tryLogin(undefined, { restClient })
          await tryLogin(undefined, { restClient })

          const loginAfterLimit = await restClient
            .POST(`/${slug}/login`, {
              body: JSON.stringify({
                email: userEmail,
                password,
              }),
              headers: {
                Authorization: `JWT ${token}`,
                'Content-Type': 'application/json',
              },
              method: 'post',
            })
            .then((res) => res.json())

          expect(loginAfterLimit.errors.length).toBeGreaterThan(0)

          const lockedUser = await payload.find({
            collection: slug,
            overrideAccess: true,
            showHiddenFields: true,
            where: {
              email: {
                equals: userEmail,
              },
            },
          })

          expect(lockedUser.docs[0]!.loginAttempts).toBe(2)
          expect(lockedUser.docs[0]!.lockUntil).toBeDefined()

          const manuallyReleaseLock = new Date(Date.now() - 605 * 1000).toISOString()
          await payload.db.updateOne({
            id: lockedUser.docs[0]!.id,
            collection: slug,
            data: {
              lockUntil: manuallyReleaseLock,
            },
          })

          const userAfterUpdate = await payload.findByID({
            id: lockedUser.docs[0]!.id,
            collection: slug,
            overrideAccess: true,
            showHiddenFields: true,
          })

          expect(userAfterUpdate.lockUntil).toEqual(manuallyReleaseLock)

          // login
          await restClient.POST(`/${slug}/login`, {
            body: JSON.stringify({
              email: userEmail,
              password,
            }),
            headers: {
              Authorization: `JWT ${token}`,
            },
          })

          const userResult = await payload.find({
            collection: slug,
            limit: 1,
            overrideAccess: true,
            showHiddenFields: true,
            where: {
              email: {
                equals: userEmail,
              },
            },
          })

          const { lockUntil, loginAttempts } = userResult.docs[0]

          expect(loginAttempts).toBe(0)
          expect(lockUntil).toBeNull()
        })
      })
    })

    test('should allow forgot-password by email', async ({ restClient }) => {
      // TODO: Spy on payload sendEmail function
      const response = await restClient.POST(`/${slug}/forgot-password`, {
        body: JSON.stringify({
          email,
        }),
      })
      // expect(mailSpy).toHaveBeenCalled();

      expect(response.status).toBe(200)
    })

    test('should enforce the minimum request interval when reserving an email', async ({
      payload,
    }) => {
      const authConfig = payload.collections[slug].config.auth
      const originalMinRequestInterval = authConfig.forgotPassword.minRequestInterval
      const users = await Promise.all(
        ['repeated', 'disabled-email', 'after-reset'].map((name) =>
          payload.create({
            collection: slug,
            data: {
              email: `forgot-password-${name}-${uuid()}@example.com`,
              password,
            },
            overrideAccess: true,
          }),
        ),
      )
      const sendEmail = vitest.spyOn(payload.email, 'sendEmail').mockResolvedValue(undefined)
      const collectionHooks = payload.collections[slug].config.hooks
      const originalBeforeOperation = collectionHooks.beforeOperation
      const originalBeforeChange = collectionHooks.beforeChange
      const originalAfterChange = collectionHooks.afterChange
      const beforeChange = vitest.fn()
      const afterChange = vitest.fn()
      const outerReq = { transactionID: 'outer-transaction' }
      let shouldDisableEmail = false
      collectionHooks.beforeOperation = [
        ...(originalBeforeOperation ?? []),
        ({ args }) => (shouldDisableEmail ? { ...args, disableEmail: true } : args),
      ]
      collectionHooks.beforeChange = [
        ...(originalBeforeChange ?? []),
        ({ data, req }) => {
          beforeChange(req.transactionID === outerReq.transactionID)
          return data
        },
      ]
      collectionHooks.afterChange = [
        ...(originalAfterChange ?? []),
        ({ doc }) => {
          afterChange()
          return doc
        },
      ]
      authConfig.forgotPassword.minRequestInterval = 300000

      try {
        const firstToken = await payload.forgotPassword({
          collection: slug,
          data: { email: users[0]!.email },
          overrideAccess: true,
          req: outerReq,
        })
        const secondToken = await payload.forgotPassword({
          collection: slug,
          data: { email: users[0]!.email },
          overrideAccess: true,
        })
        expect(firstToken).not.toBeNull()
        expect(beforeChange).toHaveBeenCalledWith(true)
        expect(afterChange).toHaveBeenCalledTimes(1)
        expect(outerReq.transactionID).toBe('outer-transaction')
        expect(secondToken).toBeNull()

        const tokenWithDisabledEmail = await payload.forgotPassword({
          collection: slug,
          data: { email: users[0]!.email },
          disableEmail: true,
          overrideAccess: true,
        })
        expect(tokenWithDisabledEmail).not.toBeNull()

        beforeChange.mockClear()
        shouldDisableEmail = true
        await payload.forgotPassword({
          collection: slug,
          data: { email: users[1]!.email },
          overrideAccess: true,
          req: outerReq,
        })
        expect(beforeChange).toHaveBeenCalledWith(true)
        shouldDisableEmail = false
        const tokenAfterDisabledEmail = await payload.forgotPassword({
          collection: slug,
          data: { email: users[1]!.email },
          overrideAccess: true,
        })
        expect(tokenAfterDisabledEmail).not.toBeNull()

        const resetToken = await payload.forgotPassword({
          collection: slug,
          data: { email: users[2]!.email },
          overrideAccess: true,
        })
        await payload.resetPassword({
          collection: slug,
          data: {
            password: `${password}-after-reset`,
            token: resetToken,
          },
          overrideAccess: true,
        })
        const tokenAfterReset = await payload.forgotPassword({
          collection: slug,
          data: { email: users[2]!.email },
          overrideAccess: true,
        })
        expect(tokenAfterReset).toBeNull()
        expect(sendEmail).toHaveBeenCalledTimes(3)
      } finally {
        authConfig.forgotPassword.minRequestInterval = originalMinRequestInterval
        collectionHooks.beforeOperation = originalBeforeOperation
        collectionHooks.beforeChange = originalBeforeChange
        collectionHooks.afterChange = originalAfterChange
        sendEmail.mockRestore()
        await Promise.all(
          users.map((user) =>
            payload.delete({ id: user.id, collection: slug, overrideAccess: true }),
          ),
        )
      }
    })

    test('should serialize concurrent reset email requests', async ({ payload }) => {
      const authConfig = payload.collections[slug].config.auth
      const originalMinRequestInterval = authConfig.forgotPassword.minRequestInterval
      const user = await payload.create({
        collection: slug,
        data: {
          email: `forgot-password-concurrent-${uuid()}@example.com`,
          password,
        },
        overrideAccess: true,
      })
      let releaseFirstEmail: () => void = () => undefined
      const firstEmailPending = new Promise<void>((resolve) => {
        releaseFirstEmail = resolve
      })
      const sendEmail = vitest
        .spyOn(payload.email, 'sendEmail')
        .mockImplementationOnce(() => firstEmailPending)
        .mockResolvedValue(undefined)

      authConfig.forgotPassword.minRequestInterval = 300000

      try {
        const firstRequest = payload.forgotPassword({
          collection: slug,
          data: { email: user.email },
          overrideAccess: true,
        })

        await vitest.waitFor(() => expect(sendEmail).toHaveBeenCalledTimes(1))

        const secondRequest = payload.forgotPassword({
          collection: slug,
          data: { email: user.email },
          overrideAccess: true,
        })

        await new Promise((resolve) => setTimeout(resolve, 100))
        releaseFirstEmail()

        const [firstToken, secondToken] = await Promise.all([firstRequest, secondRequest])

        expect(firstToken).not.toBeNull()
        expect(secondToken).toBeNull()
        expect(sendEmail).toHaveBeenCalledTimes(1)
      } finally {
        authConfig.forgotPassword.minRequestInterval = originalMinRequestInterval
        releaseFirstEmail()
        sendEmail.mockRestore()
        await payload.delete({ id: user.id, collection: slug, overrideAccess: true })
      }
    })

    test('should release the request interval after an email error', async ({ payload }) => {
      const authConfig = payload.collections[slug].config.auth
      const originalMinRequestInterval = authConfig.forgotPassword.minRequestInterval
      const user = await payload.create({
        collection: slug,
        data: {
          email: `forgot-password-email-error-${uuid()}@example.com`,
          password,
        },
        overrideAccess: true,
      })
      const sendEmail = vitest
        .spyOn(payload.email, 'sendEmail')
        .mockRejectedValueOnce(new Error('Email provider unavailable'))
        .mockResolvedValue(undefined)

      authConfig.forgotPassword.minRequestInterval = 300000

      try {
        await expect(
          payload.forgotPassword({
            collection: slug,
            data: { email: user.email },
            overrideAccess: true,
          }),
        ).rejects.toThrow('Email provider unavailable')

        const retryToken = await payload.forgotPassword({
          collection: slug,
          data: { email: user.email },
          overrideAccess: true,
        })

        expect(retryToken).not.toBeNull()
        expect(sendEmail).toHaveBeenCalledTimes(2)
      } finally {
        authConfig.forgotPassword.minRequestInterval = originalMinRequestInterval
        sendEmail.mockRestore()
        await payload.delete({ id: user.id, collection: slug, overrideAccess: true })
      }
    })

    test('should allow reset password', async ({ payload }) => {
      const token = await payload.forgotPassword({
        collection: 'users',
        data: {
          email: devUser.email,
        },
        disableEmail: true,
        overrideAccess: true,
      })

      const result = await payload
        .resetPassword({
          collection: 'users',
          data: {
            password: devUser.password,
            token,
          },
          overrideAccess: true,
        })
        .catch((e) => console.error(e))

      expect(result).toBeTruthy()
    })

    test('should return a user with read access from the password reset operation', async ({
      payload,
      restClient,
    }) => {
      const user = await payload.create({
        collection: slug,
        data: {
          email: `reset-field-access-${uuid()}@example.com`,
          password,
          restrictedField: 'restricted value',
        },
        overrideAccess: true,
      })

      try {
        const token = await payload.forgotPassword({
          collection: slug,
          data: { email: user.email },
          disableEmail: true,
          overrideAccess: true,
        })
        const response = await restClient.POST(`/${slug}/reset-password`, {
          auth: false,
          body: JSON.stringify({ password, token }),
        })
        const result = await response.json()

        expect(response.status).toBe(200)
        expect(result.user.id).toBe(user.id)
        expect(result.user).not.toHaveProperty('restrictedField')
      } finally {
        await payload.delete({ id: user.id, collection: slug, overrideAccess: true })
      }
    })

    test('should enforce access control on the me route', async ({ payload, restClient }) => {
      const user = await payload.create({
        collection: slug,
        data: {
          adminOnlyField: 'admin secret',
          email: 'insecure@me.com',
          password: 'test',
          roles: ['admin'],
        },
        overrideAccess: true,
      })

      const response = await restClient.POST(`/${slug}/login`, {
        body: JSON.stringify({
          email: 'insecure@me.com',
          password: 'test',
        }),
      })

      const data = await response.json()
      const adminMe = await restClient
        .GET(`/${slug}/me`, {
          headers: {
            Authorization: `JWT ${data.token}`,
          },
        })
        .then((res) => res.json())

      expect(adminMe.user.adminOnlyField).toEqual('admin secret')

      await payload.update({
        id: user?.id || '',
        collection: slug,
        data: {
          roles: ['editor'],
        },
        overrideAccess: true,
      })

      const editorMe = await restClient
        .GET(`/${slug}/me`, {
          headers: {
            Authorization: `JWT ${data.token}`,
          },
        })
        .then((res) => res.json())
      expect(editorMe.user.adminOnlyField).toBeUndefined()
    })

    test('should not allow refreshing an invalid token', async ({ restClient }) => {
      const response = await restClient.POST(`/${slug}/refresh-token`, {
        body: JSON.stringify({
          token: 'INVALID',
        }),
      })

      const data = await response.json()

      expect(response.status).toBe(403)
      expect(data.token).toBeUndefined()
    })
  })

  test.describe('config defaults', () => {
    test('should default auth.depth to 0 when the collection does not set it', ({ payload }) => {
      expect(payload.collections[publicUsersSlug]?.config.auth.depth).toBe(0)
    })
  })

  test.describe('disableLocalStrategy', () => {
    test('should allow create of a user with disableLocalStrategy', async ({ payload }) => {
      const email = 'test@example.com'
      const user = await payload.create({
        collection: partialDisableLocalStrategiesSlug,
        data: {
          email,
          // password is not required
        },
        overrideAccess: true,
      })
      expect(user.email).toStrictEqual(email)
    })

    test('should retain fields when auth.disableLocalStrategy.enableFields is true', ({
      payload,
    }) => {
      const authFields = payload.collections[partialDisableLocalStrategiesSlug].config.fields

        .filter((field) => 'name' in field && field.name)
        .map((field) => (field as FieldAffectingData).name)

      expect(authFields).toMatchObject([
        'createdBy',
        'updatedBy',
        'updatedAt',
        'createdAt',
        'email',
        'resetPasswordToken',
        'resetPasswordExpiration',
        'salt',
        'hash',
        'resetPasswordRequestedAt',
        'loginAttempts',
        'lockUntil',
        'sessions',
      ])
    })

    test('should prevent login of user with disableLocalStrategy.', async ({ payload }) => {
      await payload.create({
        collection: partialDisableLocalStrategiesSlug,
        data: {
          email: devUser.email,
          password: devUser.password,
        },
        overrideAccess: true,
      })

      await expect(
        payload.login({
          collection: partialDisableLocalStrategiesSlug,
          data: {
            email: devUser.email,
            password: devUser.password,
          },
          overrideAccess: true,
        }),
      ).rejects.toThrow('You are not allowed to perform this action.')
    })

    test('rest - should prevent login', async ({ restClient }) => {
      const response = await restClient.POST(`/${partialDisableLocalStrategiesSlug}/login`, {
        body: JSON.stringify({
          email,
          password,
        }),
      })

      expect(response.status).toBe(403)
    })

    test('should allow to use password field', async ({ payload }) => {
      const doc = await payload.create({
        collection: 'disable-local-strategy-password',
        data: { password: '123' },
        overrideAccess: true,
      })
      expect(doc.password).toBe('123')
      const updated = await payload.update({
        id: doc.id,
        collection: 'disable-local-strategy-password',
        data: { password: '1234' },
        overrideAccess: true,
      })
      expect(updated.password).toBe('1234')
    })
  })

  test.describe('API Key', () => {
    test('should authenticate via the correct API key user', async ({ payload, restClient }) => {
      const firstAPIKey = uuid()
      const secondAPIKey = uuid()
      const user1 = await payload.create({
        collection: apiKeysSlug,
        data: { apiKey: firstAPIKey },
        overrideAccess: true,
      })
      const user2 = await payload.create({
        collection: apiKeysSlug,
        data: { apiKey: secondAPIKey },
        overrideAccess: true,
      })

      const success = await restClient
        .GET(`/${apiKeysSlug}/${user2.id}`, {
          headers: {
            Authorization: `${apiKeysSlug} API-Key ${secondAPIKey}`,
          },
        })
        .then((res) => res.json())

      expect(success.id).toStrictEqual(user2.id)
      expect(success).not.toHaveProperty('apiKey')

      const fail = await restClient.GET(`/${apiKeysSlug}/${user1.id}`, {
        headers: {
          Authorization: `${apiKeysSlug} API-Key ${secondAPIKey}`,
        },
      })

      expect(fail.status).toStrictEqual(404)

      await payload.delete({ id: user1.id, collection: apiKeysSlug, overrideAccess: true })
      await payload.delete({ id: user2.id, collection: apiKeysSlug, overrideAccess: true })
    })

    test('should allow authentication with an API key saved with sha1', async ({
      payload,
      restClient,
    }) => {
      const apiKey = uuid()
      const user = await payload.create({
        collection: apiKeysSlug,
        data: { apiKey },
        overrideAccess: true,
      })

      const sha1Index = crypto.createHmac('sha256', payload.secret).update(apiKey).digest('hex')

      await payload.db.updateOne({
        id: user.id,
        collection: apiKeysSlug,
        data: {
          apiKeyIndex: sha1Index,
        },
      })

      const response = await restClient
        .GET(`/${apiKeysSlug}/${user?.id}`, {
          headers: {
            Authorization: `${apiKeysSlug} API-Key ${apiKey}`,
          },
        })
        .then((res) => res.json())

      expect(response.id).toStrictEqual(user.id)

      await payload.delete({ id: user.id, collection: apiKeysSlug, overrideAccess: true })
    })

    test('should not remove an API key from a user when updating other fields', async ({
      payload,
      restClient,
    }) => {
      const apiKey = uuid()
      const user = await payload.create({
        collection: apiKeysSlug,
        data: {
          apiKey,
        },
        overrideAccess: true,
      })

      const updatedUser = await payload.update({
        id: user.id,
        collection: apiKeysSlug,
        data: {},
        overrideAccess: true,
      })

      const userResult = await payload.find({
        collection: apiKeysSlug,
        overrideAccess: true,
        where: {
          id: {
            equals: user.id,
          },
        },
      })

      const response = await restClient
        .GET(`/${apiKeysSlug}/me`, {
          headers: {
            Authorization: `${apiKeysSlug} API-Key ${apiKey}`,
          },
        })
        .then((res) => res.json())

      expect(updatedUser).not.toHaveProperty('apiKey')
      expect(userResult.docs[0]).not.toHaveProperty('apiKey')
      expect(response.user.id).toStrictEqual(user.id)
    })

    test('should disable api key after updating apiKey: null', async ({ payload, restClient }) => {
      const apiKey = uuid()
      const user = await payload.create({
        collection: apiKeysSlug,
        data: {
          apiKey,
        },
        overrideAccess: true,
      })

      const updatedUser = await payload.update({
        id: user.id,
        collection: apiKeysSlug,
        data: {
          apiKey: null,
        },
        overrideAccess: true,
      })

      // use the api key in a fetch to assert that it is disabled
      const response = await restClient
        .GET(`/${apiKeysSlug}/me`, {
          headers: {
            Authorization: `${apiKeysSlug} API-Key ${apiKey}`,
          },
        })
        .then((res) => res.json())

      expect(updatedUser).not.toHaveProperty('apiKey')
      expect(response.user).toBeNull()
    })
  })

  test.describe('Local API', () => {
    test('should login via the local API', async ({ payload }) => {
      const authenticated = await payload.login({
        collection: slug,
        data: {
          email: devUser.email,
          password: devUser.password,
        },
        overrideAccess: true,
      })

      expect(authenticated.token).toBeTruthy()
    })

    test('should return collection property on user documents', async ({ payload }) => {
      const testEmail = `collection-test-${Date.now()}@example.com`

      const createdUser = await payload.create({
        collection: slug,
        data: {
          email: testEmail,
          password: 'test',
          roles: ['user'],
        },
        overrideAccess: true,
      })

      expect(createdUser.collection).toBe(slug)

      const foundUser = await payload.findByID({
        id: createdUser.id,
        collection: slug,
        overrideAccess: true,
      })

      expect(foundUser.collection).toBe(slug)

      const foundUsers = await payload.find({
        collection: slug,
        overrideAccess: true,
        where: { id: { equals: createdUser.id } },
      })

      expect(foundUsers.docs[0]?.collection).toBe(slug)

      const updatedUser = await payload.update({
        id: createdUser.id,
        collection: slug,
        data: { roles: ['admin'] },
        overrideAccess: true,
      })

      expect(updatedUser.collection).toBe(slug)

      const deletedUser = await payload.delete({
        id: createdUser.id,
        collection: slug,
        overrideAccess: true,
      })

      expect(deletedUser.collection).toBe(slug)
    })

    test('should return collection property on api-keys auth collection', async ({ payload }) => {
      const createdApiKey = await payload.create({
        collection: apiKeysSlug,
        data: {},
        overrideAccess: true,
      })

      expect(createdApiKey.collection).toBe(apiKeysSlug)

      const foundApiKey = await payload.findByID({
        id: createdApiKey.id,
        collection: apiKeysSlug,
        overrideAccess: true,
      })

      expect(foundApiKey.collection).toBe(apiKeysSlug)

      const foundApiKeys = await payload.find({
        collection: apiKeysSlug,
        overrideAccess: true,
        where: { id: { equals: createdApiKey.id } },
      })

      expect(foundApiKeys.docs[0]?.collection).toBe(apiKeysSlug)

      const updatedApiKey = await payload.update({
        id: createdApiKey.id,
        collection: apiKeysSlug,
        data: {},
        overrideAccess: true,
      })

      expect(updatedApiKey.collection).toBe(apiKeysSlug)

      const deletedApiKey = await payload.delete({
        id: createdApiKey.id,
        collection: apiKeysSlug,
        overrideAccess: true,
      })

      expect(deletedApiKey.collection).toBe(apiKeysSlug)
    })

    test('should forget and reset password', async ({ payload }) => {
      const forgot = await payload.forgotPassword({
        collection: 'users',
        data: {
          email: 'dev@payloadcms.com',
        },
        overrideAccess: true,
      })

      const reset = await payload.resetPassword({
        collection: 'users',
        data: {
          password: 'test',
          token: forgot,
        },
        overrideAccess: true,
      })

      expect(reset.user.email).toStrictEqual('dev@payloadcms.com')
    })

    test('should not allow reset password if forgotPassword expiration token is expired', async ({
      payload,
    }) => {
      // Mock Date.now() to simulate the forgotPassword call happening 6 minutes ago (current expiration is set to 5 minutes)
      const authConfig = payload.collections[slug].config.auth
      const originalMinRequestInterval = authConfig.forgotPassword.minRequestInterval
      const originalDateNow = Date.now
      const mockDateNow = vitest.spyOn(Date, 'now').mockImplementation(() => {
        // Move the current time back by 6 minutes (360,000 ms)
        return originalDateNow() - 6 * 60 * 1000
      })
      authConfig.forgotPassword.minRequestInterval = 0

      let forgot
      try {
        // Call forgotPassword while the mocked Date.now() is active
        forgot = await payload.forgotPassword({
          collection: 'users',
          data: {
            email: 'dev@payloadcms.com',
          },
          overrideAccess: true,
        })
      } finally {
        // Restore the original Date.now() after the forgotPassword call
        authConfig.forgotPassword.minRequestInterval = originalMinRequestInterval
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

    test.describe('reset password with a password field override', () => {
      const userEmail = 'password-override@payloadcms.com'

      test.afterEach(async ({ payload }) => {
        for (const collection of [passwordMinLengthSlug, passwordCustomValidateSlug] as const) {
          await payload.delete({
            collection,
            overrideAccess: true,
            where: { email: { equals: userEmail } },
          })
        }
      })

      test('should reject a new password shorter than the field minLength', async ({ payload }) => {
        await payload.create({
          collection: passwordMinLengthSlug,
          data: { email: userEmail, password: 'longenough1' },
          overrideAccess: true,
        })

        const token = await payload.forgotPassword({
          collection: passwordMinLengthSlug,
          data: { email: userEmail },
          disableEmail: true,
          overrideAccess: true,
        })

        await expect(
          payload.resetPassword({
            collection: passwordMinLengthSlug,
            data: { password: 'abc', token },
            overrideAccess: true,
          }),
        ).rejects.toThrow('The following field is invalid: password')
      })

      test('should reject a new password that fails the field custom validate', async ({
        payload,
      }) => {
        await payload.create({
          collection: passwordCustomValidateSlug,
          data: { email: userEmail, password: 'hasnumber1' },
          overrideAccess: true,
        })

        const token = await payload.forgotPassword({
          collection: passwordCustomValidateSlug,
          data: { email: userEmail },
          disableEmail: true,
          overrideAccess: true,
        })

        await expect(
          payload.resetPassword({
            collection: passwordCustomValidateSlug,
            data: { password: 'nonumber', token },
            overrideAccess: true,
          }),
        ).rejects.toThrow('The following field is invalid: password')
      })

      test('should accept a new password that meets the field minLength', async ({ payload }) => {
        await payload.create({
          collection: passwordMinLengthSlug,
          data: { email: userEmail, password: 'longenough1' },
          overrideAccess: true,
        })

        const token = await payload.forgotPassword({
          collection: passwordMinLengthSlug,
          data: { email: userEmail },
          disableEmail: true,
          overrideAccess: true,
        })

        const reset = await payload.resetPassword({
          collection: passwordMinLengthSlug,
          data: { password: 'longenough2', token },
          overrideAccess: true,
        })

        expect(reset.user.email).toBe(userEmail)
      })
    })

    test.describe('Login Attempts', () => {
      const createdLoginAttemptUsers: Array<{
        collection: typeof publicUsersSlug | typeof slug
        id: number | string
      }> = []

      async function attemptLogin(
        email: string,
        password: string,
        { payload }: { payload: Payload },
      ) {
        return payload.login({
          collection: slug,
          data: {
            email,
            password,
          },
          overrideAccess: false,
        })
      }

      async function createLoginAttemptUser({
        id,
        collection = slug,
        email,
        payload,
      }: {
        collection?: typeof publicUsersSlug | typeof slug
        email: string
        id?: string
        payload: Payload
      }) {
        const user = await payload.create({
          collection,
          data: {
            email,
            ...(id ? { id } : {}),
            password,
          },
          overrideAccess: true,
        })

        createdLoginAttemptUsers.push({ id: user.id, collection })

        return user
      }

      async function getLoginAttemptUser({
        id,
        collection = slug,
        payload,
      }: {
        collection?: typeof publicUsersSlug | typeof slug
        id: number | string
        payload: Payload
      }) {
        return await payload.findByID({
          id,
          collection,
          overrideAccess: true,
          showHiddenFields: true,
        })
      }

      async function setLoginAttemptLock({
        id,
        collection = slug,
        payload,
      }: {
        collection?: typeof publicUsersSlug | typeof slug
        id: number | string
        payload: Payload
      }) {
        await payload.db.updateOne({
          id,
          collection,
          data: {
            lockUntil: new Date(Date.now() + 600 * 1000).toISOString(),
            loginAttempts: 2,
          },
        })
      }

      test.afterEach(async ({ payload }) => {
        for (const { id, collection } of createdLoginAttemptUsers) {
          await payload.delete({
            id,
            collection,
            overrideAccess: true,
          })
        }

        createdLoginAttemptUsers.length = 0
      })

      test('should reset the login attempts after a successful login', async ({ payload }) => {
        // fail 1
        try {
          const failedLogin = await attemptLogin(devUser.email, 'wrong-password', { payload })
          expect(failedLogin).toBeUndefined()
        } catch (error) {
          expect((error as Error).message).toBe('The email or password provided is incorrect.')
        }

        // successful login 1
        const successfulLogin = await attemptLogin(devUser.email, devUser.password, { payload })
        expect(successfulLogin).toBeDefined()

        // fail 2
        try {
          const failedLogin = await attemptLogin(devUser.email, 'wrong-password', { payload })
          expect(failedLogin).toBeUndefined()
        } catch (error) {
          expect((error as Error).message).toBe('The email or password provided is incorrect.')
        }

        // successful login 2 without exceeding attempts
        const successfulLogin2 = await attemptLogin(devUser.email, devUser.password, { payload })
        expect(successfulLogin2).toBeDefined()

        const user = await payload.findByID({
          id: successfulLogin2.user.id,
          collection: slug,
          overrideAccess: true,
          showHiddenFields: true,
        })

        expect(user.loginAttempts).toBe(0)
        expect(user.lockUntil).toBeNull()
      })

      test('should lock the user after too many failed login attempts', async ({ payload }) => {
        const now = new Date()
        // fail 1
        try {
          const failedLogin = await attemptLogin(devUser.email, 'wrong-password', { payload })
          expect(failedLogin).toBeUndefined()
        } catch (error) {
          expect((error as Error).message).toBe('The email or password provided is incorrect.')
        }

        // fail 2
        try {
          const failedLogin = await attemptLogin(devUser.email, 'wrong-password', { payload })
          expect(failedLogin).toBeUndefined()
        } catch (error) {
          expect((error as Error).message).toBe('The email or password provided is incorrect.')
        }

        // fail 3
        try {
          const failedLogin = await attemptLogin(devUser.email, 'wrong-password', { payload })
          expect(failedLogin).toBeUndefined()
        } catch (error) {
          expect((error as Error).message).toBe(
            'This user is locked due to having too many failed login attempts.',
          )
        }

        const userQuery = await payload.find({
          collection: slug,
          overrideAccess: true,
          showHiddenFields: true,
          where: {
            email: {
              equals: devUser.email,
            },
          },
        })

        expect(userQuery.docs[0]).toBeDefined()

        const user = userQuery.docs[0]
        expect(user!.loginAttempts).toBe(2)
        expect(user!.lockUntil).toBeDefined()
        expect(typeof user!.lockUntil).toBe('string')
        expect(new Date(user!.lockUntil).getTime()).toBeGreaterThan(now.getTime())
      })

      test('should allow force unlocking of a user', async ({ payload }) => {
        await payload.unlock({
          collection: slug,
          data: {
            email: devUser.email,
          } as any,
          overrideAccess: true,
        })

        const userQuery = await payload.find({
          collection: slug,
          overrideAccess: true,
          showHiddenFields: true,
          where: {
            email: {
              equals: devUser.email,
            },
          },
        })

        expect(userQuery.docs[0]).toBeDefined()

        const user = userQuery.docs[0]
        expect(user!.loginAttempts).toBe(0)
        expect(user!.lockUntil).toBeNull()
      })

      test('should always unlock a user after password reset', async ({ payload }) => {
        const authConfig = payload.collections[slug].config.auth
        const legacyAuthConfig = authConfig as {
          unlockOnPasswordReset?: boolean
        } & typeof authConfig
        legacyAuthConfig.unlockOnPasswordReset = false
        const user = await payload.create({
          collection: slug,
          data: {
            email: `unlock-on-reset-${uuid()}@example.com`,
            password: 'password-before-reset',
          },
          overrideAccess: true,
        })

        try {
          await payload.db.updateOne({
            id: user.id,
            collection: slug,
            data: {
              lockUntil: new Date(Date.now() + 60000).toISOString(),
              loginAttempts: 2,
            },
          })

          const resetToken = await payload.forgotPassword({
            collection: slug,
            data: { email: user.email },
            disableEmail: true,
            overrideAccess: true,
          })

          await payload.resetPassword({
            collection: slug,
            data: {
              password: 'password-after-reset',
              token: resetToken,
            },
            overrideAccess: true,
          })

          const unlockedUser = await payload.findByID({
            id: user.id,
            collection: slug,
            overrideAccess: true,
            showHiddenFields: true,
          })

          expect(unlockedUser.loginAttempts).toBe(0)
          expect(unlockedUser.lockUntil).toBeNull()
        } finally {
          delete legacyAuthConfig.unlockOnPasswordReset
          await payload.delete({ id: user.id, collection: slug, overrideAccess: true })
        }
      })

      test('should allow admin auth users to unlock any auth collection user by default', async ({
        payload,
      }) => {
        const adminUser = await createLoginAttemptUser({
          email: `admin-${uuid()}@example.com`,
          payload,
        })
        const publicUser = await createLoginAttemptUser({
          collection: publicUsersSlug,
          email: `public-${uuid()}@example.com`,
          payload,
        })

        await setLoginAttemptLock({ id: publicUser.id, collection: publicUsersSlug, payload })

        const req = await createPayloadRequest({ payload, user: adminUser })

        await payload.unlock({
          collection: publicUsersSlug,
          data: {
            email: publicUser.email,
          } as any,
          overrideAccess: false,
          req,
        })

        const unlockedUser = await getLoginAttemptUser({
          id: publicUser.id,
          collection: publicUsersSlug,
          payload,
        })

        expect(unlockedUser.loginAttempts).toBe(0)
        expect(unlockedUser.lockUntil).toBeNull()
      })

      test('should deny default unlock access to non-admin auth users', async ({ payload }) => {
        const currentUser = await createLoginAttemptUser({
          collection: publicUsersSlug,
          email: `current-${uuid()}@example.com`,
          payload,
        })
        const selectedUser = await createLoginAttemptUser({
          collection: publicUsersSlug,
          email: `selected-${uuid()}@example.com`,
          payload,
        })

        await setLoginAttemptLock({ id: selectedUser.id, collection: publicUsersSlug, payload })

        const req = await createPayloadRequest({ payload, user: currentUser })

        await expect(
          payload.unlock({
            collection: publicUsersSlug,
            data: {
              email: selectedUser.email,
            } as any,
            overrideAccess: false,
            req,
          }),
        ).rejects.toThrow(Forbidden)

        const lockedUser = await getLoginAttemptUser({
          id: selectedUser.id,
          collection: publicUsersSlug,
          payload,
        })

        expect(lockedUser.loginAttempts).toBe(2)
        expect(lockedUser.lockUntil).toBeDefined()
      })
    })
  })

  test.describe('Email - format validation', () => {
    const mockT = vitest.fn((key) => key) // Mocks translation function

    const mockContext: Parameters<EmailFieldValidation>[1] = {
      // @ts-expect-error: Mocking context for email validation
      blockData: {},
      data: {},
      path: ['email'],
      preferences: { fields: {} },
      req: {
        payload: {
          collections: {} as Record<string, never>,
          config: {} as SanitizedConfig,
        } as unknown as BasePayload,
        t: mockT,
      },
      required: true,
      siblingData: {},
    }
    test('should allow standard formatted emails', () => {
      expect(emailValidation('user@example.com', mockContext)).toBe(true)
      expect(emailValidation('user.name+alias@example.co.uk', mockContext)).toBe(true)
      expect(emailValidation('user-name@example.org', mockContext)).toBe(true)
      expect(emailValidation('user@ex--ample.com', mockContext)).toBe(true)
      expect(emailValidation("user'payload@example.org", mockContext)).toBe(true)
    })

    test('should not allow emails with double quotes', () => {
      expect(emailValidation('"user"@example.com', mockContext)).toBe('validation:emailAddress')
      expect(emailValidation('user@"example.com"', mockContext)).toBe('validation:emailAddress')
      expect(emailValidation('"user@example.com"', mockContext)).toBe('validation:emailAddress')
    })

    test('should not allow emails with spaces', () => {
      expect(emailValidation('user @example.com', mockContext)).toBe('validation:emailAddress')
      expect(emailValidation('user@ example.com', mockContext)).toBe('validation:emailAddress')
      expect(emailValidation('user name@example.com', mockContext)).toBe('validation:emailAddress')
    })

    test('should not allow emails with consecutive dots', () => {
      expect(emailValidation('user..name@example.com', mockContext)).toBe('validation:emailAddress')
      expect(emailValidation('user@example..com', mockContext)).toBe('validation:emailAddress')
    })

    test('should not allow emails with invalid domains', () => {
      expect(emailValidation('user@example', mockContext)).toBe('validation:emailAddress')
      expect(emailValidation('user@example..com', mockContext)).toBe('validation:emailAddress')
      expect(emailValidation('user@example.c', mockContext)).toBe('validation:emailAddress')
    })

    test('should not allow domains starting or ending with a hyphen', () => {
      expect(emailValidation('user@-example.com', mockContext)).toBe('validation:emailAddress')
      expect(emailValidation('user@example-.com', mockContext)).toBe('validation:emailAddress')
    })
    test('should not allow emails that start with dot', () => {
      expect(emailValidation('.user@example.com', mockContext)).toBe('validation:emailAddress')
    })
    test('should not allow emails that have a comma', () => {
      expect(emailValidation('user,name@example.com', mockContext)).toBe('validation:emailAddress')
    })
  })

  test.describe('Sessions', () => {
    const expectSessionOperationToPreserveConcurrentUpdate = async ({
      operation,
      payload,
      userID,
    }: {
      operation: () => Promise<unknown>
      payload: Payload
      userID: number | string
    }): Promise<void> => {
      const concurrentValue = `concurrent-update-${Date.now()}`
      const updateOne = payload.db.updateOne.bind(payload.db)
      let concurrentUpdateInjected = false

      const updateOneSpy = vitest
        .spyOn(payload.db, 'updateOne')
        .mockImplementation(async (args) => {
          const isTargetSessionWrite =
            !concurrentUpdateInjected &&
            args.collection === slug &&
            args.id === userID &&
            args.returning === false &&
            Array.isArray(args.data.sessions)

          if (isTargetSessionWrite) {
            concurrentUpdateInjected = true

            await updateOne({
              id: userID,
              collection: slug,
              data: {
                custom: concurrentValue,
              },
              req: args.req,
            })
          }

          return updateOne(args)
        })

      try {
        await operation()
      } finally {
        updateOneSpy.mockRestore()
      }

      const updatedUser = await payload.findByID({
        id: userID,
        collection: slug,
      })

      expect(concurrentUpdateInjected).toBe(true)
      expect(updatedUser).toMatchObject({
        custom: concurrentValue,
        loginMetadata: [{ info: 'preserve-session-metadata' }],
        roles: ['user'],
      })
    }

    test('should set a session on a user', async ({ payload }) => {
      const authenticated = await payload.login({
        collection: slug,
        data: {
          email: devUser.email,
          password: devUser.password,
        },
        overrideAccess: true,
      })

      expect(authenticated.token).toBeTruthy()

      const user = await payload.db.find<User>({
        collection: slug,
        where: {
          id: {
            equals: authenticated.user.id,
          },
        },
      })

      expect(Array.isArray(user.docs[0]?.sessions)).toBeTruthy()

      const decoded = jwtDecode<{ sid: string }>(String(authenticated.token))

      expect(decoded.sid).toBeDefined()

      const matchedSession = user.docs[0]?.sessions?.find(({ id }) => id === decoded.sid)

      expect(matchedSession).toBeDefined()
      expect(matchedSession?.createdAt).toBeDefined()
      expect(matchedSession?.expiresAt).toBeDefined()
    })

    test('should preserve concurrent field updates when logging in', async ({ payload }) => {
      expect.hasAssertions()

      const testUser = await payload.create({
        collection: slug,
        data: {
          custom: 'before-login',
          email: `session-login-${Date.now()}@example.com`,
          loginMetadata: [{ info: 'preserve-session-metadata' }],
          password: 'test123',
          roles: ['user'],
        },
      })

      try {
        await expectSessionOperationToPreserveConcurrentUpdate({
          operation: async () => {
            const result = await payload.login({
              collection: slug,
              data: {
                email: testUser.email,
                password: 'test123',
              },
            })

            expect(result.token).toBeTruthy()
          },
          payload,
          userID: testUser.id,
        })
      } finally {
        await payload.delete({
          id: testUser.id,
          collection: slug,
        })
      }
    })

    test('should log out a user and delete only the session being logged out', async ({
      payload,
      restClient,
    }) => {
      const authenticated = await payload.login({
        collection: slug,
        data: {
          email: devUser.email,
          password: devUser.password,
        },
        overrideAccess: true,
      })

      const authenticated2 = await payload.login({
        collection: slug,
        data: {
          email: devUser.email,
          password: devUser.password,
        },
        overrideAccess: true,
      })

      await restClient.POST(`/${slug}/logout`, {
        headers: {
          Authorization: `JWT ${authenticated.token}`,
        },
      })

      const user = await payload.db.find<User>({
        collection: slug,
        where: {
          email: {
            equals: devUser.email,
          },
        },
      })

      const decoded = jwtDecode<{ sid: string }>(String(authenticated.token))
      expect(decoded.sid).toBeDefined()

      const remainingSessions = user.docs[0]?.sessions ?? []

      const loggedOutSession = remainingSessions.find(({ id }) => id === decoded.sid)
      expect(loggedOutSession).toBeUndefined()

      const decoded2 = jwtDecode<{ sid: string }>(String(authenticated2.token))
      expect(decoded2.sid).toBeDefined()

      const existingSession = remainingSessions.find(({ id }) => id === decoded2.sid)
      expect(existingSession?.id).toStrictEqual(decoded2.sid)
    })

    test('should preserve concurrent field updates when logging out', async ({
      payload,
      restClient,
    }) => {
      expect.hasAssertions()

      const testUser = await payload.create({
        collection: slug,
        data: {
          custom: 'before-logout',
          email: `session-logout-${Date.now()}@example.com`,
          loginMetadata: [{ info: 'preserve-session-metadata' }],
          password: 'test123',
          roles: ['user'],
        },
      })
      const authenticated = await payload.login({
        collection: slug,
        data: {
          email: testUser.email,
          password: 'test123',
        },
      })

      try {
        await expectSessionOperationToPreserveConcurrentUpdate({
          operation: async () => {
            const response = await restClient.POST(`/${slug}/logout`, {
              headers: {
                Authorization: `JWT ${authenticated.token}`,
              },
            })

            expect(response.status).toBe(200)
          },
          payload,
          userID: testUser.id,
        })
      } finally {
        await payload.delete({
          id: testUser.id,
          collection: slug,
        })
      }
    })

    test('should refresh an existing session', async ({ payload, restClient }) => {
      const authenticated = await payload.login({
        collection: slug,
        data: {
          email: devUser.email,
          password: devUser.password,
        },
        overrideAccess: true,
      })

      const decoded = jwtDecode<{ sid: string }>(String(authenticated.token))

      const user = await payload.db.find<User>({
        collection: slug,
        where: {
          email: {
            equals: devUser.email,
          },
        },
      })

      const matchedSession = user.docs[0]?.sessions?.find(({ id }) => id === decoded.sid)

      const refreshed = await restClient
        .POST(`/${slug}/refresh-token`, {
          headers: {
            Authorization: `JWT ${authenticated.token}`,
          },
        })
        .then((res) => res.json())

      const refreshedUser = await payload.db.find<User>({
        collection: slug,
        where: {
          email: {
            equals: devUser.email,
          },
        },
      })

      const decodedRefreshed = jwtDecode<{ sid: string }>(String(refreshed.refreshedToken))

      const matchedRefreshedSession = refreshedUser.docs[0]?.sessions?.find(
        ({ id }) => id === decodedRefreshed.sid,
      )

      expect(decodedRefreshed.sid).toStrictEqual(decoded.sid)

      expect(new Date(matchedSession?.expiresAt as unknown as string).getTime()).toBeLessThan(
        new Date(matchedRefreshedSession?.expiresAt).getTime(),
      )
    })

    test('should preserve concurrent field updates when refreshing a session', async ({
      payload,
      restClient,
    }) => {
      expect.hasAssertions()

      const testUser = await payload.create({
        collection: slug,
        data: {
          custom: 'before-refresh',
          email: `session-refresh-${Date.now()}@example.com`,
          loginMetadata: [{ info: 'preserve-session-metadata' }],
          password: 'test123',
          roles: ['user'],
        },
      })
      const authenticated = await payload.login({
        collection: slug,
        data: {
          email: testUser.email,
          password: 'test123',
        },
      })

      try {
        await expectSessionOperationToPreserveConcurrentUpdate({
          operation: async () => {
            const response = await restClient.POST(`/${slug}/refresh-token`, {
              headers: {
                Authorization: `JWT ${authenticated.token}`,
              },
            })

            expect(response.status).toBe(200)
          },
          payload,
          userID: testUser.id,
        })
      } finally {
        await payload.delete({
          id: testUser.id,
          collection: slug,
        })
      }
    })

    test('should reject a refresh when its session is revoked after authentication', async ({
      payload,
      restClient,
    }) => {
      const authenticated = await payload.login({
        collection: slug,
        data: {
          email: devUser.email,
          password: devUser.password,
        },
        overrideAccess: true,
      })
      const { sid } = jwtDecode<{ sid: string }>(String(authenticated.token))

      const logoutResponse = await restClient.POST(`/${slug}/logout`, {
        headers: {
          Authorization: `JWT ${authenticated.token}`,
        },
      })
      const req = await createPayloadRequest({
        payload,
        user: {
          ...authenticated.user,
          _sid: sid,
        },
      })

      expect(logoutResponse.status).toBe(200)
      await expect(
        refreshOperation({
          collection: payload.collections[slug],
          req,
        }),
      ).rejects.toBeInstanceOf(Forbidden)
    })

    test('should not authenticate a user who has a JWT but its session has been terminated', async ({
      payload,
      restClient,
    }) => {
      const authenticated = await payload.login({
        collection: slug,
        data: {
          email: devUser.email,
          password: devUser.password,
        },
        overrideAccess: true,
      })

      await restClient.POST(`/${slug}/logout?allSessions=true`, {
        headers: {
          Authorization: `JWT ${authenticated.token}`,
        },
      })

      const user = await payload.db.find<User>({
        collection: slug,
        where: {
          email: {
            equals: devUser.email,
          },
        },
      })

      const remainingSessions = user.docs[0]?.sessions
      expect(remainingSessions).toHaveLength(0)

      const meQuery = await restClient
        .GET(`/${slug}/me`, {
          headers: {
            Authorization: `JWT ${authenticated.token}`,
          },
        })
        .then((res) => res.json())

      expect(meQuery.user).toBeNull()
    })

    test('should clean up expired sessions when logging in', async ({ payload }) => {
      const userWithExpiredSession = await payload.create({
        collection: slug,
        data: {
          email: `${devUser.email}.au`,
          password: devUser.password,
          roles: ['admin'],
          sessions: [
            {
              id: uuid(),
              createdAt: new Date().toDateString(),
              expiresAt: new Date(new Date().getTime() - 5000).toDateString(), // Set an expired session
            },
          ],
        },
        overrideAccess: true,
      })

      expect(userWithExpiredSession.sessions).toHaveLength(1)

      await payload.login({
        collection: slug,
        data: {
          email: devUser.email,
          password: devUser.password,
        },
        overrideAccess: true,
      })

      const user2 = await payload.db.find<User>({
        collection: slug,
        where: {
          email: {
            equals: devUser.email,
          },
        },
      })

      expect(user2.docs[0]?.sessions).toHaveLength(1)
    })

    test('should not update updatedAt when creating a session', async ({ payload }) => {
      // Create a user
      const testUser = await payload.create({
        collection: slug,
        data: {
          email: `test.updatedAt.${Date.now()}@example.com`,
          password: 'test123',
          roles: ['admin'],
        },
        overrideAccess: true,
      })

      const originalUpdatedAt = testUser.updatedAt

      // Wait a moment to ensure timestamps would differ if updated
      await new Promise((resolve) => setTimeout(resolve, 100))

      // Login to create a session
      await payload.login({
        collection: slug,
        data: {
          email: testUser.email,
          password: 'test123',
        },
        overrideAccess: true,
      })

      // Fetch the user to check updatedAt
      const userAfterLogin = await payload.db.findOne<User>({
        collection: slug,
        where: {
          id: {
            equals: testUser.id,
          },
        },
      })

      // updatedAt should not have changed
      expect(userAfterLogin?.updatedAt).toEqual(originalUpdatedAt)
      expect(Array.isArray(userAfterLogin?.sessions)).toBeTruthy()
      expect(userAfterLogin?.sessions?.length).toBeGreaterThan(0)
    })

    test('should not update updatedAt when logging out', async ({ payload, restClient }) => {
      // Create and login
      const testUser = await payload.create({
        collection: slug,
        data: {
          email: `test.logout.${Date.now()}@example.com`,
          password: 'test123',
          roles: ['admin'],
        },
        overrideAccess: true,
      })

      const authenticated = await payload.login({
        collection: slug,
        data: {
          email: testUser.email,
          password: 'test123',
        },
        overrideAccess: true,
      })

      const userAfterLogin = await payload.db.findOne<User>({
        collection: slug,
        where: {
          id: {
            equals: testUser.id,
          },
        },
      })

      const updatedAtAfterLogin = userAfterLogin?.updatedAt

      // Wait a moment
      await new Promise((resolve) => setTimeout(resolve, 100))

      // Logout
      await restClient.POST(`/${slug}/logout`, {
        headers: {
          Authorization: `JWT ${authenticated.token}`,
        },
      })

      // Fetch the user to check updatedAt
      const userAfterLogout = await payload.db.findOne<User>({
        collection: slug,
        where: {
          id: {
            equals: testUser.id,
          },
        },
      })

      // updatedAt should not have changed
      expect(userAfterLogout?.updatedAt).toEqual(updatedAtAfterLogin)
    })

    test('should not update updatedAt when refreshing a session', async ({
      payload,
      restClient,
    }) => {
      // Create and login
      const testUser = await payload.create({
        collection: slug,
        data: {
          email: `test.refresh.${Date.now()}@example.com`,
          password: 'test123',
          roles: ['admin'],
        },
        overrideAccess: true,
      })

      const authenticated = await payload.login({
        collection: slug,
        data: {
          email: testUser.email,
          password: 'test123',
        },
        overrideAccess: true,
      })

      const userAfterLogin = await payload.db.findOne<User>({
        collection: slug,
        where: {
          id: {
            equals: testUser.id,
          },
        },
      })

      const updatedAtAfterLogin = userAfterLogin?.updatedAt

      // Wait a moment
      await new Promise((resolve) => setTimeout(resolve, 100))

      // Refresh token
      await restClient.POST(`/${slug}/refresh-token`, {
        headers: {
          Authorization: `JWT ${authenticated.token}`,
        },
      })

      // Fetch the user to check updatedAt
      const userAfterRefresh = await payload.db.findOne<User>({
        collection: slug,
        where: {
          id: {
            equals: testUser.id,
          },
        },
      })

      // updatedAt should not have changed
      expect(userAfterRefresh?.updatedAt).toEqual(updatedAtAfterLogin)
    })
  })

  test.describe('rotateSecret - PAYLOAD_SECRET rotation', () => {
    const OLD_SECRET = rotateSecretOldSecret
    const createdIDs: Array<{ collection: string; id: number | string }> = []

    const deriveKey = (secret: string) =>
      crypto.createHash('sha256').update(secret).digest('hex').slice(0, 32)

    const indexFor = (secret: string, rawApiKey: string) =>
      crypto.createHmac('sha256', deriveKey(secret)).update(rawApiKey).digest('hex')

    // Produces a pre-v1 aes-256-ctr ciphertext (the format used before the v1
    // envelope), to exercise the legacy read/upgrade path.
    const legacyCtrEncrypt = (value: string, secret: string) => {
      const iv = crypto.randomBytes(16)
      const cipher = crypto.createCipheriv('aes-256-ctr', deriveKey(secret), iv)
      return iv.toString('hex') + cipher.update(value, 'utf8', 'hex') + cipher.final('hex')
    }

    // Writes a v1-envelope apiKey/apiKeyIndex encrypted under the old secret
    // directly at the DB layer, bypassing field hooks, to simulate data left
    // over from before a rotation (already on the v1 envelope, previous key).
    const seedPreRotationV1User = async (
      {
        collection = rotateSecretSlug,
        data = {},
        rawApiKey,
      }: {
        collection?: string
        data?: Record<string, unknown>
        rawApiKey: string
      },
      { payload }: { payload: Payload },
    ) => {
      const user = await payload.create({
        collection,
        data: { apiKey: rawApiKey, ...data },
        overrideAccess: true,
      })
      createdIDs.push({ id: user.id, collection })

      await payload.db.updateOne({
        id: user.id,
        collection,
        data: {
          apiKey: payload.encrypt(rawApiKey, { secret: OLD_SECRET }),
          apiKeyIndex: indexFor(OLD_SECRET, rawApiKey),
        },
        returning: false,
      })

      return user
    }

    // Seeds a row whose apiKeyIndex matches neither the old nor the current
    // secret, forcing rotateSecret to fail-closed.
    const seedCorruptUser = async (
      collection = rotateSecretSlug,
      { payload }: { payload: Payload },
    ) => {
      const rawApiKey = uuid()
      const user = await payload.create({
        collection,
        data: { apiKey: rawApiKey },
        overrideAccess: true,
      })
      createdIDs.push({ id: user.id, collection })

      await payload.db.updateOne({
        id: user.id,
        collection,
        data: {
          apiKey: payload.encrypt(rawApiKey, { secret: OLD_SECRET }),
          apiKeyIndex: 'this-index-matches-no-secret',
        },
        returning: false,
      })

      return user
    }

    test.afterEach(async ({ payload }) => {
      const idsByCollection = new Map<string, Array<number | string>>()
      for (const { id, collection } of createdIDs) {
        idsByCollection.set(collection, [...(idsByCollection.get(collection) ?? []), id])
      }
      for (const [collection, ids] of idsByCollection) {
        await payload.delete({ collection, overrideAccess: true, where: { id: { in: ids } } })
      }
      createdIDs.length = 0
    })

    test('should re-key apiKey and apiKeyIndex from the old secret to the current secret', async ({
      payload,
    }) => {
      const rawApiKey = uuid()
      const user = await seedPreRotationV1User({ rawApiKey }, { payload })

      const result = await rotateSecret({
        collections: [rotateSecretSlug],
        oldSecret: OLD_SECRET,
        payload,
      })

      expect(result).toEqual({ migrated: 1, skipped: 0 })

      const raw = await payload.db.findOne<any>({
        collection: rotateSecretSlug,
        where: { id: { equals: user.id } },
      })

      expect(payload.decrypt(raw.apiKey)).toBe(rawApiKey)
      expect(raw.apiKeyIndex).toBe(indexFor(payload.config.secret, rawApiKey))
    })

    test('reencrypt should re-key a value to the active secret', ({ payload }) => {
      const rawValue = 'super-sensitive-value'
      const oldCiphertext = payload.encrypt(rawValue, { secret: OLD_SECRET })

      const rekeyed = payload.reencrypt(oldCiphertext, { oldSecret: OLD_SECRET })

      expect(payload.decrypt(rekeyed)).toBe(rawValue)

      // The rekeyed value carries the active key id, not the previous secret's.
      const oldKeyId = oldCiphertext.split(':')[1]
      const newKeyId = rekeyed.split(':')[1]
      expect(newKeyId).not.toBe(oldKeyId)
      expect(newKeyId).toBe(payload.encryptionKeyring.active.keyId)
    })

    test('should authenticate an api key indexed under a previous secret, then re-key it', async ({
      payload,
      restClient,
    }) => {
      const rawApiKey = uuid()
      const user = await seedPreRotationV1User({ rawApiKey }, { payload })

      const authHeaders = { Authorization: `${rotateSecretSlug} API-Key ${rawApiKey}` }

      // The old secret is in the keyring (previousSecrets), so the key already
      // authenticates via its old-secret index - zero downtime during rotation.
      const before = await restClient.GET(`/${rotateSecretSlug}/${user.id}`, {
        headers: authHeaders,
      })
      expect(before.status).toBe(200)

      await rotateSecret({ collections: [rotateSecretSlug], oldSecret: OLD_SECRET, payload })

      // Still authenticates, now via the current-secret index.
      const after = await restClient.GET(`/${rotateSecretSlug}/${user.id}`, {
        headers: authHeaders,
      })
      expect(after.status).toBe(200)

      const raw = await payload.db.findOne<any>({
        collection: rotateSecretSlug,
        where: { id: { equals: user.id } },
      })
      expect(raw.apiKeyIndex).toBe(indexFor(payload.config.secret, rawApiKey))
    })

    test('should be idempotent and skip already-migrated rows on re-run', async ({ payload }) => {
      const rawApiKey = uuid()
      await seedPreRotationV1User({ rawApiKey }, { payload })

      await rotateSecret({ collections: [rotateSecretSlug], oldSecret: OLD_SECRET, payload })
      const rerun = await rotateSecret({
        collections: [rotateSecretSlug],
        oldSecret: OLD_SECRET,
        payload,
      })

      expect(rerun).toEqual({ migrated: 0, skipped: 1 })
    })

    test('should keep earlier migrations after an abort and complete on a fixed re-run', async ({
      payload,
    }) => {
      const rawApiKey = uuid()
      // The migratable row and the corrupt row live in different collections, and
      // rotateSecret drains collections in the order passed. So the first
      // collection is fully re-keyed before the second aborts - deterministic for
      // any primary-key type (UUID ids don't order by creation like integers do).
      const migratable = await seedPreRotationV1User({ rawApiKey }, { payload })
      const corrupt = await seedCorruptUser(rotateSecretSecondarySlug, { payload })

      const rotateArgs = {
        collections: [rotateSecretSlug, rotateSecretSecondarySlug],
        oldSecret: OLD_SECRET,
        payload,
      }

      await expect(rotateSecret(rotateArgs)).rejects.toThrow(/could not verify apiKey/)

      // The collection processed before the abort stays migrated to the current secret.
      const raw = await payload.db.findOne<any>({
        collection: rotateSecretSlug,
        where: { id: { equals: migratable.id } },
      })
      expect(raw.apiKeyIndex).toBe(indexFor(payload.config.secret, rawApiKey))
      expect(payload.decrypt(raw.apiKey)).toBe(rawApiKey)

      // Remove the corrupt row; the re-run completes and skips the migrated row.
      await payload.delete({
        id: corrupt.id,
        collection: rotateSecretSecondarySlug,
        overrideAccess: true,
      })
      const rerun = await rotateSecret(rotateArgs)
      expect(rerun).toEqual({ migrated: 0, skipped: 1 })
    })

    test('should abort without writing when the old secret is wrong', async ({ payload }) => {
      const rawApiKey = uuid()
      const user = await seedPreRotationV1User({ rawApiKey }, { payload })

      const before = await payload.db.findOne<any>({
        collection: rotateSecretSlug,
        where: { id: { equals: user.id } },
      })

      await expect(
        rotateSecret({
          collections: [rotateSecretSlug],
          oldSecret: 'the-wrong-old-secret',
          payload,
        }),
      ).rejects.toThrow(/could not verify apiKey/)

      const after = await payload.db.findOne<any>({
        collection: rotateSecretSlug,
        where: { id: { equals: user.id } },
      })

      expect(after.apiKey).toBe(before.apiKey)
      expect(after.apiKeyIndex).toBe(before.apiKeyIndex)
    })

    test('should not modify data during a dry run', async ({ payload }) => {
      const rawApiKey = uuid()
      const user = await seedPreRotationV1User({ rawApiKey }, { payload })

      const result = await rotateSecret({
        collections: [rotateSecretSlug],
        dryRun: true,
        oldSecret: OLD_SECRET,
        payload,
      })

      expect(result).toEqual({ migrated: 1, skipped: 0 })

      const raw = await payload.db.findOne<any>({
        collection: rotateSecretSlug,
        where: { id: { equals: user.id } },
      })

      // Both artifacts are still under the old secret - nothing was written.
      expect(raw.apiKeyIndex).toBe(indexFor(OLD_SECRET, rawApiKey))
      expect(payload.decrypt(raw.apiKey, { secret: OLD_SECRET })).toBe(rawApiKey)
    })

    test('should re-key and upgrade a legacy aes-256-ctr value to the v1 envelope', async ({
      payload,
    }) => {
      const rawApiKey = uuid()
      const user = await payload.create({
        collection: rotateSecretSlug,
        data: { apiKey: rawApiKey },
        overrideAccess: true,
      })
      createdIDs.push({ id: user.id, collection: rotateSecretSlug })

      // Seed the pre-v1 (aes-256-ctr) format under the old secret.
      await payload.db.updateOne({
        id: user.id,
        collection: rotateSecretSlug,
        data: {
          apiKey: legacyCtrEncrypt(rawApiKey, OLD_SECRET),
          apiKeyIndex: indexFor(OLD_SECRET, rawApiKey),
        },
        returning: false,
      })

      const result = await rotateSecret({
        collections: [rotateSecretSlug],
        oldSecret: OLD_SECRET,
        payload,
      })
      expect(result).toEqual({ migrated: 1, skipped: 0 })

      const raw = await payload.db.findOne<any>({
        collection: rotateSecretSlug,
        where: { id: { equals: user.id } },
      })
      // Upgraded to the v1 envelope and readable under the current secret.
      expect(raw.apiKey.startsWith('v1:')).toBe(true)
      expect(payload.decrypt(raw.apiKey)).toBe(rawApiKey)
      expect(raw.apiKeyIndex).toBe(indexFor(payload.config.secret, rawApiKey))
    })

    test('should mask (not throw) an apiKey encrypted under a secret not in the keyring', async ({
      payload,
    }) => {
      const rawApiKey = uuid()
      const user = await payload.create({
        collection: rotateSecretSlug,
        data: { apiKey: rawApiKey },
        overrideAccess: true,
      })
      createdIDs.push({ id: user.id, collection: rotateSecretSlug })

      await payload.db.updateOne({
        id: user.id,
        collection: rotateSecretSlug,
        data: { apiKey: payload.encrypt(rawApiKey, { secret: 'a-secret-not-in-the-keyring' }) },
        returning: false,
      })

      // Reading through the Local API runs the afterRead decrypt hook, which must
      // mask the undecryptable field rather than failing the whole document read.
      const doc = await payload.findByID({
        id: user.id,
        collection: rotateSecretSlug,
        overrideAccess: true,
      })
      expect(doc).not.toHaveProperty('apiKey')
    })

    test('should leave password logins working on a rotated collection', async ({ payload }) => {
      const rawApiKey = uuid()
      const loginEmail = 'rotate-login@example.com'
      const loginPassword = 'Password123'

      await seedPreRotationV1User(
        {
          collection: rotateSecretLoginSlug,
          data: { email: loginEmail, password: loginPassword },
          rawApiKey,
        },
        { payload },
      )

      const result = await rotateSecret({
        collections: [rotateSecretLoginSlug],
        oldSecret: OLD_SECRET,
        payload,
      })
      expect(result.migrated).toBe(1)

      // Password login on the same collection still works after its api keys
      // were re-keyed - the salt/hash never involved the secret.
      const { token } = await payload.login({
        collection: rotateSecretLoginSlug,
        data: { email: loginEmail, password: loginPassword },
        overrideAccess: true,
      })
      expect(token).toBeDefined()
    })

    test('should skip rows that have an apiKey ciphertext but no apiKeyIndex', async ({
      payload,
    }) => {
      const rawApiKey = uuid()
      const user = await seedPreRotationV1User({ rawApiKey }, { payload })

      // Simulate a disabled API key: ciphertext present, index cleared.
      await payload.db.updateOne({
        id: user.id,
        collection: rotateSecretSlug,
        data: { apiKeyIndex: null },
        returning: false,
      })

      const result = await rotateSecret({
        collections: [rotateSecretSlug],
        oldSecret: OLD_SECRET,
        payload,
      })

      // Does not throw, and the index-less row is neither migrated nor skipped.
      expect(result).toEqual({ migrated: 0, skipped: 0 })
    })
  })

  test.describe('encryption envelope (v1) and keyring', () => {
    const legacyCtrEncrypt = (value: string, secret: string) => {
      const key = crypto.createHash('sha256').update(secret).digest('hex').slice(0, 32)
      const iv = crypto.randomBytes(16)
      const cipher = crypto.createCipheriv('aes-256-ctr', key, iv)
      return iv.toString('hex') + cipher.update(value, 'utf8', 'hex') + cipher.final('hex')
    }

    test('should encrypt with the v1 aes-256-gcm envelope and round-trip', ({ payload }) => {
      const encrypted = payload.encrypt('secret-value')

      expect(encrypted.startsWith('v1:')).toBe(true)
      expect(encrypted.split(':')[1]).toBe(payload.encryptionKeyring.active.keyId)
      expect(payload.decrypt(encrypted)).toBe('secret-value')
    })

    test('should still decrypt legacy aes-256-ctr values', ({ payload }) => {
      const legacy = legacyCtrEncrypt('legacy-value', payload.config.secret)

      expect(legacy.startsWith('v1:')).toBe(false)
      expect(payload.decrypt(legacy)).toBe('legacy-value')
    })

    test('should throw when a v1 value has been tampered with', ({ payload }) => {
      const encrypted = payload.encrypt('tamper-me')
      const lastChar = encrypted.slice(-1)
      const tampered = encrypted.slice(0, -1) + (lastChar === 'a' ? 'b' : 'a')

      expect(() => payload.decrypt(tampered)).toThrow()
    })

    test('should throw when no keyring secret matches the value key id', ({ payload }) => {
      const encrypted = payload.encrypt('x', { secret: 'a-secret-not-in-the-keyring' })

      expect(() => payload.decrypt(encrypted)).toThrow(/no secret in the keyring/)
    })

    // Hand-signs an HS256 JWT (jose verifies with the utf8 bytes of the derived
    // key), re-using a real login's token data so session validation still passes.
    const signHS256 = ({
      protectedHeader = { alg: 'HS256', authVersion: 1, typ: 'JWT' },
      secret,
      tokenData,
    }: {
      protectedHeader?: Record<string, unknown>
      secret: string
      tokenData: Record<string, unknown>
    }) => {
      const key = crypto.createHash('sha256').update(secret).digest('hex').slice(0, 32)
      const b64 = (obj: unknown) => Buffer.from(JSON.stringify(obj)).toString('base64url')
      const data = `${b64(protectedHeader)}.${b64(tokenData)}`
      const signature = crypto.createHmac('sha256', key).update(data).digest('base64url')
      return `${data}.${signature}`
    }

    test('should verify a JWT signed under a previous secret, and reject an unknown secret', async ({
      payload,
      restClient,
    }) => {
      const { token, user } = await payload.login({
        collection: slug,
        data: { email, password },
        overrideAccess: true,
      })

      const { exp: _exp, iat: _iat, ...tokenData } = jwtDecode<Record<string, unknown>>(token)
      const nowInSeconds = Math.floor(Date.now() / 1000)
      const freshTokenData = { ...tokenData, exp: nowInSeconds + 3600, iat: nowInSeconds }

      // Signed under a previousSecret (in the keyring) - still authenticates.
      const underPrevious = await restClient
        .GET('/users/me', {
          headers: {
            Authorization: `JWT ${signHS256({ secret: rotateSecretOldSecret, tokenData: freshTokenData })}`,
          },
        })
        .then((res) => res.json())
      expect(underPrevious.user?.id).toBe(user?.id)

      // Signed under a secret not in the keyring - rejected.
      const underUnknown = await restClient
        .GET('/users/me', {
          headers: {
            Authorization: `JWT ${signHS256({ secret: 'a-secret-not-in-the-keyring', tokenData: freshTokenData })}`,
          },
        })
        .then((res) => res.json())
      expect(underUnknown.user).toBeFalsy()
    })

    test('should reject a token without the authentication header version', async ({
      payload,
      restClient,
    }) => {
      const { token } = await payload.login({
        collection: slug,
        data: { email, password },
        overrideAccess: true,
      })
      const { exp: _exp, iat: _iat, ...tokenData } = jwtDecode<Record<string, unknown>>(token)
      const nowInSeconds = Math.floor(Date.now() / 1000)

      const response = await restClient
        .GET('/users/me', {
          headers: {
            Authorization: `JWT ${signHS256({
              protectedHeader: { alg: 'HS256', typ: 'JWT' },
              secret: payload.config.secret,
              tokenData: {
                ...tokenData,
                authVersion: 1,
                exp: nowInSeconds + 3600,
                iat: nowInSeconds,
              },
            })}`,
          },
        })
        .then((res) => res.json())

      expect(response.user).toBeFalsy()
    })
  })

  test.describe('credential change sessions', () => {
    const createdUserIDs: Array<number | string> = []

    test.afterEach(async ({ payload }) => {
      for (const id of createdUserIDs) {
        await payload.delete({ id, collection: slug, overrideAccess: true }).catch(() => null)
      }
      createdUserIDs.length = 0
    })

    test('should remove pre-existing sessions after a password reset', async ({
      payload,
      restClient,
    }) => {
      const userEmail = `session-reset-${Date.now()}@example.com`

      const user = await payload.create({
        collection: slug,
        data: { email: userEmail, password: 'original-pw' },
        overrideAccess: true,
      })
      createdUserIDs.push(user.id)

      const preReset = await payload.login({
        collection: slug,
        data: { email: userEmail, password: 'original-pw' },
        overrideAccess: true,
      })

      const preResetSid = jwtDecode<{ sid: string }>(String(preReset.token)).sid

      const resetToken = await payload.forgotPassword({
        collection: slug,
        data: { email: userEmail },
        disableEmail: true,
        overrideAccess: true,
      })

      await payload.resetPassword({
        collection: slug,
        data: { password: 'new-pw', token: resetToken },
        overrideAccess: true,
      })

      const dbUser = await payload.db.find<User>({
        collection: slug,
        where: { email: { equals: userEmail } },
      })

      const remainingSessions = dbUser.docs[0]?.sessions ?? []
      expect(remainingSessions.find(({ id }) => id === preResetSid)).toBeUndefined()

      const meWithOldToken = await restClient
        .GET(`/${slug}/me`, { headers: { Authorization: `JWT ${preReset.token}` } })
        .then((res) => res.json())
      expect(meWithOldToken.user).toBeNull()
    })

    test('should remove other sessions when a user changes their own password', async ({
      payload,
      restClient,
    }) => {
      const userEmail = `session-change-${Date.now()}@example.com`

      const user = await payload.create({
        collection: slug,
        data: { email: userEmail, password: 'original-pw' },
        overrideAccess: true,
      })
      createdUserIDs.push(user.id)

      const currentSession = await restClient
        .POST(`/${slug}/login`, {
          body: JSON.stringify({ email: userEmail, password: 'original-pw' }),
        })
        .then((res) => res.json())

      const otherSession = await restClient
        .POST(`/${slug}/login`, {
          body: JSON.stringify({ email: userEmail, password: 'original-pw' }),
        })
        .then((res) => res.json())

      await restClient.PATCH(`/${slug}/${user.id}`, {
        body: JSON.stringify({ password: 'changed-pw' }),
        headers: { Authorization: `JWT ${currentSession.token}` },
      })

      const meWithOtherToken = await restClient
        .GET(`/${slug}/me`, { headers: { Authorization: `JWT ${otherSession.token}` } })
        .then((res) => res.json())
      expect(meWithOtherToken.user).toBeNull()

      const meWithCurrentToken = await restClient
        .GET(`/${slug}/me`, { headers: { Authorization: `JWT ${currentSession.token}` } })
        .then((res) => res.json())
      expect(meWithCurrentToken.user?.id).toStrictEqual(user.id)
    })

    test('should remove all sessions when a password is changed without a live session', async ({
      payload,
      restClient,
    }) => {
      const userEmail = `session-admin-change-${Date.now()}@example.com`

      const user = await payload.create({
        collection: slug,
        data: { email: userEmail, password: 'original-pw' },
        overrideAccess: true,
      })
      createdUserIDs.push(user.id)

      const existingSession = await payload.login({
        collection: slug,
        data: { email: userEmail, password: 'original-pw' },
        overrideAccess: true,
      })

      await payload.update({
        id: user.id,
        collection: slug,
        data: { password: 'admin-changed-pw' },
        overrideAccess: true,
      })

      const dbUser = await payload.db.find<User>({
        collection: slug,
        where: { email: { equals: userEmail } },
      })
      expect(dbUser.docs[0]?.sessions ?? []).toHaveLength(0)

      const meWithOldToken = await restClient
        .GET(`/${slug}/me`, { headers: { Authorization: `JWT ${existingSession.token}` } })
        .then((res) => res.json())
      expect(meWithOldToken.user).toBeNull()
    })

    test("should keep the acting user signed in when changing another user's password", async ({
      payload,
      restClient,
    }) => {
      const actingUserEmail = `session-acting-${Date.now()}@example.com`
      const otherUserEmail = `session-other-${Date.now()}@example.com`

      const actingUser = await payload.create({
        collection: slug,
        data: { email: actingUserEmail, password: 'original-pw', roles: ['admin'] },
        overrideAccess: true,
      })
      createdUserIDs.push(actingUser.id)

      const otherUser = await payload.create({
        collection: slug,
        data: { email: otherUserEmail, password: 'original-pw' },
        overrideAccess: true,
      })
      createdUserIDs.push(otherUser.id)

      const actingSession = await restClient
        .POST(`/${slug}/login`, {
          body: JSON.stringify({ email: actingUserEmail, password: 'original-pw' }),
        })
        .then((res) => res.json())

      const otherSession = await restClient
        .POST(`/${slug}/login`, {
          body: JSON.stringify({ email: otherUserEmail, password: 'original-pw' }),
        })
        .then((res) => res.json())

      const updateResponse = await restClient.PATCH(`/${slug}/${otherUser.id}`, {
        body: JSON.stringify({ password: 'changed-pw' }),
        headers: { Authorization: `JWT ${actingSession.token}` },
      })
      expect(updateResponse.status).toBe(200)

      const meWithOtherToken = await restClient
        .GET(`/${slug}/me`, { headers: { Authorization: `JWT ${otherSession.token}` } })
        .then((res) => res.json())
      expect(meWithOtherToken.user).toBeNull()

      const meWithActingToken = await restClient
        .GET(`/${slug}/me`, { headers: { Authorization: `JWT ${actingSession.token}` } })
        .then((res) => res.json())
      expect(meWithActingToken.user?.id).toStrictEqual(actingUser.id)
    })
  })
})
