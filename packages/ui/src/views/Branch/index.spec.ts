import { expect, test, vi } from 'vitest'

import { BranchChangesView } from './index.js'

vi.mock('../../exports/client/index.js', () => ({
  BranchChanges: () => null,
  SetDocumentStepNav: () => null,
}))

test('should read scoped branch state only after the branch access check', async () => {
  const find = vi.fn(async ({ collection }: { collection: string }) => ({
    docs: [],
    totalPages: collection === 'payload-branch-merges' ? 1 : undefined,
  }))
  const findByID = vi.fn(async () => ({ status: 'open', name: 'campaign' }))

  await BranchChangesView({
    initPageResult: {
      collectionConfig: {
        admin: {},
        labels: { plural: 'Branches' },
      },
      docID: 1,
      req: {
        i18n: { t: (key: string) => key },
        payload: {
          config: { branching: { enabled: true, scope: { field: { name: 'tenant' } } } },
          find,
          findByID,
        },
        user: { id: 1 },
      },
    },
    searchParams: {},
  } as never)

  expect(findByID).toHaveBeenCalledWith(
    expect.objectContaining({ collection: 'payload-branches', overrideAccess: false }),
  )
  expect(find).toHaveBeenCalledWith(
    expect.objectContaining({ collection: 'payload-branch-changes', overrideAccess: true }),
  )
  expect(find).toHaveBeenCalledWith(
    expect.objectContaining({
      collection: 'payload-jobs',
      overrideAccess: true,
      where: expect.objectContaining({
        and: expect.arrayContaining([
          { 'input.branch': { equals: 'campaign' } },
          { 'input.branchID': { equals: '1' } },
        ]),
      }),
    }),
  )

  const branchChangeReadIndex = find.mock.calls.findIndex(
    ([args]) => args.collection === 'payload-branch-changes',
  )
  const scheduledJobReadIndex = find.mock.calls.findIndex(
    ([args]) => args.collection === 'payload-jobs',
  )

  expect(findByID.mock.invocationCallOrder[0]).toBeLessThan(
    find.mock.invocationCallOrder[branchChangeReadIndex]!,
  )
  expect(findByID.mock.invocationCallOrder[0]).toBeLessThan(
    find.mock.invocationCallOrder[scheduledJobReadIndex]!,
  )
})

test.each([
  ['1.5', 1],
  ['2.9', 2],
  ['0.5', 1],
  ['0', 1],
  ['-3', 1],
  ['Infinity', 1],
  ['invalid', 1],
])('should normalize history page %s to %i', async (historyPage, expectedPage) => {
  const find = vi.fn(async () => ({ docs: [], totalPages: 3 }))

  await BranchChangesView({
    initPageResult: {
      collectionConfig: { admin: {}, labels: { plural: 'Branches' } },
      docID: 1,
      req: {
        i18n: { t: (key: string) => key },
        payload: {
          config: { branching: { enabled: true } },
          find,
          findByID: vi.fn(async () => ({ name: 'campaign' })),
        },
        user: { id: 1 },
      },
    },
    searchParams: { historyPage },
  } as never)

  expect(find).toHaveBeenCalledWith(
    expect.objectContaining({ collection: 'payload-branch-merges', page: expectedPage }),
  )
})
