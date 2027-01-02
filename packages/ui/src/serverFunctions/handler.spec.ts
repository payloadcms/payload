import type { AdminContext, PayloadRequest, SanitizedConfig, ServerFunctionHandler } from 'payload'

import { UnauthorizedError } from 'payload'
import { beforeEach, expect, it, vi } from 'vitest'

import { createServerFunctionHandler } from './handler.js'

const { internalFn } = vi.hoisted(() => ({ internalFn: vi.fn() }))

vi.mock('./registry.js', () => ({ sharedServerFunctions: { 'form-state': internalFn } }))

const customFn = vi.fn()
const findOne = vi.fn()
const initAdminContext = vi.fn()
const config = {} as SanitizedConfig
const importMap = {}
const setupArgs = { collectionSlug: 'users', operation: 'create' }
let context: AdminContext
let handler: ServerFunctionHandler

beforeEach(() => {
  vi.resetAllMocks()
  internalFn.mockReturnValue('internal result')
  customFn.mockReturnValue('custom result')
  findOne.mockResolvedValue(null)
  context = {
    cookies: new Map(),
    locale: { code: 'fr', label: 'French' },
    permissions: {},
    req: {
      payload: {
        collections: { users: { config: { auth: {} } } },
        config: { admin: { user: 'users' } },
        findOne,
      },
      user: null,
    } as unknown as PayloadRequest,
    user: null,
  }
  initAdminContext.mockResolvedValue(context)
  handler = createServerFunctionHandler({ initAdminContext })
})

it.each([
  { hasUser: false, canAccessAdmin: false },
  { hasUser: false, canAccessAdmin: true },
  { hasUser: true, canAccessAdmin: false },
  { hasUser: true, canAccessAdmin: undefined },
  { hasUser: true, canAccessAdmin: true },
])(
  'should gate internal functions behind admin access while allowing public access to custom functions (%j)',
  async ({ hasUser, canAccessAdmin }) => {
    context.req.user = hasUser ? { id: 'user-id', collection: 'users' } : null
    context.permissions = { canAccessAdmin }

    const args = { req: {}, user: {}, permissions: { canAccessAdmin: true } }
    const internalResult = dispatch({ args })

    if (hasUser && canAccessAdmin) {
      expect(await internalResult).toBe('internal result')
      expect(internalFn).toHaveBeenCalledExactlyOnceWith({ ...context, importMap })
    } else {
      await expect(internalResult).rejects.toThrow(UnauthorizedError)
      expect(internalFn).not.toHaveBeenCalled()
    }

    expect(await dispatch({ name: 'custom', args, serverFunctions: { custom: customFn } })).toBe(
      'custom result',
    )
    expect(customFn).toHaveBeenCalledExactlyOnceWith({ ...context, importMap })
    expect(findOne).not.toHaveBeenCalled()
  },
)

it('should initialize server actions against the originating admin URL', async () => {
  const requestURL = 'http://localhost/admin/collections/posts?branch=campaign&locale=es'
  context.req.user = { id: 'user-id', collection: 'users' }
  context.permissions = { canAccessAdmin: true }
  context.req.branch = 'campaign'

  await dispatch({ requestURL })

  expect(initAdminContext).toHaveBeenCalledWith(expect.objectContaining({ requestURL }))
  expect(internalFn).toHaveBeenCalledWith(
    expect.objectContaining({ req: expect.objectContaining({ branch: 'campaign' }) }),
  )
})

it('should allow anonymous first-user setup when the admin collection is empty', async () => {
  expect(await dispatch({ args: setupArgs })).toBe('internal result')
  expect(findOne).toHaveBeenCalledExactlyOnceWith({
    collection: 'users',
    depth: 0,
    overrideAccess: true,
  })
  expect(internalFn).toHaveBeenCalledExactlyOnceWith({ ...setupArgs, ...context, importMap })
})

it('should reject anonymous first-user setup when the admin collection has users', async () => {
  findOne.mockResolvedValue({ id: 'existing-user' })

  await expect(dispatch({ args: setupArgs })).rejects.toThrow(UnauthorizedError)
  expect(internalFn).not.toHaveBeenCalled()
  expect(findOne).toHaveBeenCalledTimes(1)
})

it.each([false, undefined])(
  'should prevent users denied admin access from using the first-user setup exception (%s)',
  async (canAccessAdmin) => {
    context.req.user = { id: 'user-id', collection: 'users' }
    context.permissions = { canAccessAdmin }

    await expect(dispatch({ args: setupArgs })).rejects.toThrow(UnauthorizedError)
    expect(internalFn).not.toHaveBeenCalled()
    expect(findOne).not.toHaveBeenCalled()
  },
)

it.each([
  { args: { ...setupArgs, id: 'existing-document' }, isReplacement: false },
  { args: { ...setupArgs, collectionSlug: 'members' }, isReplacement: false },
  { args: { ...setupArgs, schemaPath: 'members.details' }, isReplacement: false },
  { args: setupArgs, isReplacement: true },
])(
  'should prevent spoofing first-user setup with a different target or handler (%j)',
  async ({ args, isReplacement }) => {
    if (isReplacement) {
      handler = createServerFunctionHandler({
        initAdminContext,
        serverFunctions: { 'form-state': customFn },
      })
    }

    await expect(dispatch({ args })).rejects.toThrow(UnauthorizedError)
    expect(internalFn).not.toHaveBeenCalled()
    expect(customFn).not.toHaveBeenCalled()
    expect(findOne).not.toHaveBeenCalled()
  },
)

function dispatch(args: Partial<Parameters<ServerFunctionHandler>[0]> = {}) {
  return handler({ config, importMap, name: 'form-state', args: {}, ...args })
}
