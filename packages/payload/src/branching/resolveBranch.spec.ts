import type { PayloadRequest } from '../types/index.js'

import { expect, test, vi } from 'vitest'

import { isolateObjectProperty } from '../utilities/isolateObjectProperty.js'
import { assertBranchMergeValidationWriteAllowed } from './mergeWriteGuard.js'
import { isolateBranchState, loadBranchManifest } from './resolveBranch.js'
import { createBranchMergeValidationRequest } from './validation.js'

test('should share the pending manifest read and wait for its populated result', async () => {
  let complete!: (value: { docs: object[] }) => void
  const find = vi.fn(
    () =>
      new Promise((resolve) => {
        complete = resolve
      }),
  )
  const req = {
    branch: 'campaign',
    context: {},
    payload: { config: { branching: { enabled: true } }, db: { find } },
  } as unknown as PayloadRequest
  const first = loadBranchManifest(req)
  const second = loadBranchManifest(req)

  complete({ docs: [{ collectionSlug: 'posts', doc: { value: 'id' }, operation: 'update' }] })

  expect((await first).get('posts')).toEqual(['id'])
  expect((await second).get('posts')).toEqual(['id'])
  expect(find).toHaveBeenCalledOnce()
})

test('should retry a manifest read after a rejected query', async () => {
  const find = vi
    .fn()
    .mockRejectedValueOnce(new Error('Unavailable'))
    .mockResolvedValueOnce({
      docs: [{ collectionSlug: 'posts', doc: { value: 'id' }, operation: 'delete' }],
    })
  const req = {
    branch: 'campaign',
    context: {},
    payload: { config: { branching: { enabled: true } }, db: { find } },
  } as unknown as PayloadRequest

  await expect(loadBranchManifest(req)).rejects.toThrow('Unavailable')
  expect((await loadBranchManifest(req)).get('posts')).toEqual(['id'])
  expect(find).toHaveBeenCalledTimes(2)
})

test('should preserve native Request properties when isolating a branch', async () => {
  const req = Object.assign(
    new Request('https://example.com/api/posts?branch=campaign', {
      headers: { 'x-test': 'preserved' },
      method: 'POST',
      body: 'payload',
    }),
    { branch: 'campaign', context: {} },
  ) as unknown as PayloadRequest
  const isolated = isolateBranchState({ req: req })

  expect(isolated.url).toBe(req.url)
  expect(isolated.method).toBe('POST')
  expect(isolated.headers.get('x-test')).toBe('preserved')
  expect(await isolated.text()).toBe('payload')
  isolated.branch = 'other'
  expect(req.branch).toBe('campaign')
})

test('should isolate merge validation and upload request properties', () => {
  const req = { branch: 'campaign', context: {}, query: {}, locale: 'en' } as PayloadRequest
  const isolated = isolateBranchState({ req })

  isolated.operation = 'validate'
  isolated.locale = 'de'
  isolated.query = { branch: 'main' }
  isolated.file = undefined

  expect(req.operation).toBeUndefined()
  expect(req.locale).toBe('en')
  expect(req.query).toEqual({})
  expect(Object.hasOwn(req, 'file')).toBe(false)
})

test('should only copy the selected change IDs when a merge hook reads them', () => {
  const changes = ['first', 'second']
  let reads = 0
  const req = {
    context: {
      _branchState: {
        get manifest() {
          throw new Error('Validation should discard the source branch manifest')
        },
      },
    },
    data: {
      branch: 'preview',
      get changes() {
        reads++
        return changes
      },
    },
  } as PayloadRequest
  const validationReq = createBranchMergeValidationRequest({ req })
  const first = createBranchMergeValidationRequest({ req: validationReq })
  const second = createBranchMergeValidationRequest({ req: validationReq })

  expect(first.data!.branch).toBe('preview')
  expect(reads).toBe(0)
  first.data!.changes.push('third')
  expect(second.data!.changes).toEqual(['first', 'second'])
  expect(req.data!.changes).toEqual(['first', 'second'])
})

test('should isolate the result of a parsed request JSON method in merge hooks', async () => {
  const data = { changes: ['first', 'second'] }
  const req = Object.assign(
    new Request('https://example.com/api/merge', { body: JSON.stringify(data), method: 'POST' }),
    { context: {}, data },
  )

  await req.text()
  req.json = async () => data

  const cloned = createBranchMergeValidationRequest({ req: req as PayloadRequest })
  const parsed = await cloned.json!()

  parsed.changes.pop()
  expect(data.changes).toEqual(['first', 'second'])
})

test('should skip cloning a consumed body for each merge request', async () => {
  const req = Object.assign(
    new Request('https://example.com/api/merge', { body: 'merge', method: 'POST' }),
    { context: {}, data: { changes: ['first', 'second'] } },
  )
  await req.text()
  const clone = vi.spyOn(req, 'clone')

  const first = createBranchMergeValidationRequest({ req: req as PayloadRequest })
  const second = createBranchMergeValidationRequest({ req: req as PayloadRequest })

  expect(first.method).toBe('POST')
  expect(second.data?.changes).toEqual(['first', 'second'])
  expect(clone).not.toHaveBeenCalled()
})

test('should preserve native Fetch cloning and construction for a readable merge request', async () => {
  const req = Object.assign(
    new Request('https://example.com/api/merge', { body: 'merge request', method: 'POST' }),
    { context: {}, data: { changes: ['first', 'second'] } },
  )
  const validationReq = createBranchMergeValidationRequest({ req: req as PayloadRequest })

  validationReq.headers.set('x-check', 'local')
  expect(validationReq.clone!().headers.get('x-check')).toBe('local')
  const copy = new Request(validationReq as Request)

  expect(await copy.text()).toBe('merge request')
  expect(req.bodyUsed).toBe(false)
  expect(req.headers.has('x-check')).toBe(false)
})

test('should preserve the effective proxy transaction, locale and user for each validation request', () => {
  const original = {
    context: {},
    query: { branch: 'preview', nested: { value: 1 } },
  } as PayloadRequest
  const req = isolateObjectProperty(original, ['transactionID', 'locale', 'user'])

  req.transactionID = 'outer'
  req.locale = 'fr'
  req.user = { id: 'user', collection: 'users', roles: ['editor'] } as PayloadRequest['user']

  const first = createBranchMergeValidationRequest({ req })
  const second = createBranchMergeValidationRequest({ req })

  expect(first.transactionID).toBe('outer')
  expect(first.locale).toBe('fr')
  expect(first.user).toEqual(req.user)
  expect(first.query.branch).toBeUndefined()
  expect(() => assertBranchMergeValidationWriteAllowed({ req: first })).toThrow()

  first.transactionID = 'inner'
  first.locale = 'en'
  ;(first.user as { roles: string[] }).roles.push('admin')
  ;(first.query.nested as { value: number }).value = 2
  expect(second.transactionID).toBe('outer')
  expect(second.locale).toBe('fr')
  expect(second.user).toMatchObject({ roles: ['editor'] })
  expect(second.query.nested).toEqual({ value: 1 })
  expect(req.transactionID).toBe('outer')
  expect(req.locale).toBe('fr')
  expect(req.user).toMatchObject({ roles: ['editor'] })
  expect(req.query).toEqual({ branch: 'preview', nested: { value: 1 } })
})
