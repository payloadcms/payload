import type { Payload, User } from 'payload'

import fs from 'fs'
import { createPayloadRequest } from 'payload'
import { assert, expect } from 'vitest'

import { test } from '../__helpers/int/vitest.js'
import { devUser } from '../credentials.js'
import { branchesSlug, excludedSlug, headerGlobalSlug, pagesSlug, postsSlug } from './shared.js'

let payload: Payload
let editor: User

/**
 * How many database queries branching costs, per operation.
 *
 * The budgets include branch access checks and recording the signed-in author of changes.
 * Reads use depth zero to measure the document query without populating the author.
 * The numbers are asserted, so adding a query to a hot
 * path fails here with the count that changed. Wall-clock timings would be noise on CI;
 * query counts are exact, and they are the thing that scales.
 *
 * The same numbers hold on MongoDB and SQLite. When one legitimately changes, update the
 * expectation here.
 */
const METHODS = [
  'count',
  'countVersions',
  'create',
  'createGlobal',
  'createVersion',
  'deleteBranchGlobal',
  'deleteMany',
  'deleteOne',
  'deleteVersions',
  'find',
  'findDistinct',
  'findGlobal',
  'findGlobalVersions',
  'findOne',
  'findVersions',
  'queryDrafts',
  'updateGlobal',
  'updateMany',
  'updateOne',
  'updateVersion',
  'upsert',
  'upsertBranchGlobalChange',
]

let recording = false
let calls: string[] = []

const install = () => {
  for (const method of METHODS) {
    const original = (payload.db as Record<string, any>)[method]

    if (typeof original !== 'function') {
      continue
    }

    ;(payload.db as Record<string, any>)[method] = function (args: any, ...rest: any[]) {
      if (recording) {
        const slug = args?.collection ?? args?.global ?? args?.globalSlug ?? '—'

        calls.push(`${method}:${slug}`)
      }

      return original.call(this, args, ...rest)
    }
  }
}

const measure = async (fn: () => Promise<unknown>) => {
  calls = []
  recording = true

  try {
    await fn()
  } finally {
    recording = false
  }

  const branching = calls.filter(
    (call) => call.includes('payload-branch') || call.includes(branchesSlug),
  ).length

  return { branching, calls: calls.slice(), total: calls.length }
}

const rows: string[] = []

const record = ({
  branch,
  label,
  main,
}: {
  branch: { branching: number; total: number }
  label: string
  main?: { total: number }
}) => {
  rows.push(
    `| ${label} | ${main ? main.total : '—'} | ${branch.total} (${branch.branching} branching) | ${
      main ? `+${branch.total - main.total}` : '—'
    } |`,
  )
}

test.suite('Branching query cost', { config: './config.ts', resetBetweenTests: false }, () => {
  const branch = 'perfwork'

  test.beforeAll(async ({ payloadInstance }) => {
    payload = payloadInstance
    const login = await payload.login({ collection: 'users', data: devUser })
    assert(login.user, 'Expected the seeded user to sign in.')
    editor = login.user
    install()

    await payload.create({
      depth: 0,
      user: editor,
      collection: branchesSlug,
      data: { name: branch },
    })
  })

  test('should add one branch access lookup to each read', async () => {
    const post = await payload.create({
      depth: 0,
      user: editor,
      collection: postsSlug,
      data: { title: 'main' },
    })
    await payload.create({
      depth: 0,
      user: editor,
      collection: pagesSlug,
      data: { _status: 'published', title: 'main' },
    })

    const reads = [
      {
        label: 'find',
        onBranch: () =>
          payload.find({
            depth: 0,
            user: editor,
            branch,
            collection: postsSlug,
            pagination: false,
          }),
        onMain: () =>
          payload.find({ depth: 0, user: editor, collection: postsSlug, pagination: false }),
      },
      {
        label: 'findByID',
        onBranch: () =>
          payload.findByID({ depth: 0, user: editor, id: post.id, branch, collection: postsSlug }),
        onMain: () =>
          payload.findByID({ depth: 0, user: editor, id: post.id, collection: postsSlug }),
      },
      {
        label: 'count',
        onBranch: () => payload.count({ user: editor, branch, collection: postsSlug }),
        onMain: () => payload.count({ user: editor, collection: postsSlug }),
      },
      {
        label: 'findDistinct',
        onBranch: () =>
          payload.findDistinct({
            depth: 0,
            user: editor,
            branch,
            collection: postsSlug,
            field: 'title',
          }),
        onMain: () =>
          payload.findDistinct({ depth: 0, user: editor, collection: postsSlug, field: 'title' }),
      },
      {
        label: 'find (drafts)',
        onBranch: () =>
          payload.find({
            depth: 0,
            user: editor,
            branch,
            collection: pagesSlug,
            draft: true,
            pagination: false,
          }),
        onMain: () =>
          payload.find({
            depth: 0,
            user: editor,
            collection: pagesSlug,
            draft: true,
            pagination: false,
          }),
      },
      {
        // Official adapters resolve the branch fork boundary in the database query.
        label: 'findVersions',
        onBranch: () =>
          payload.findVersions({
            depth: 0,
            user: editor,
            branch,
            collection: pagesSlug,
            pagination: false,
          }),
        onMain: () =>
          payload.findVersions({
            depth: 0,
            user: editor,
            collection: pagesSlug,
            pagination: false,
          }),
      },
      {
        // A global fetches both candidate rows in one query and picks.
        label: 'findGlobal',
        onBranch: () =>
          payload.findGlobal({ depth: 0, user: editor, slug: headerGlobalSlug, branch }),
        onMain: () => payload.findGlobal({ depth: 0, user: editor, slug: headerGlobalSlug }),
      },
    ]

    for (const read of reads) {
      const main = await measure(read.onMain)
      const onBranch = await measure(read.onBranch)

      record({ branch: onBranch, label: read.label, main })

      expect(onBranch.calls).toEqual([`find:${branchesSlug}`, ...main.calls])
    }
  })

  /**
   * The question this guards: does reading many documents on a branch cost more queries
   * than reading one? It must not — the predicate resolves the whole result set in the
   * database, so an N+1 would mean the union was being assembled in application code.
   */
  test('should cost the same for one document as for a page of them', async () => {
    const branchDocs: (number | string)[] = []
    const mainDocs: (number | string)[] = []

    for (let index = 0; index < 10; index++) {
      const doc = await payload.create({
        depth: 0,
        user: editor,
        collection: pagesSlug,
        data: { _status: 'published', title: `n+1 main ${index}` },
      })

      mainDocs.push(doc.id)
    }

    // A mixed page: some documents read through to main, some are the branch's forks, some
    // the branch created, and one is tombstoned — every case the predicate has to resolve.
    for (const id of mainDocs.slice(0, 3)) {
      await payload.update({
        depth: 0,
        user: editor,
        id,
        branch,
        collection: pagesSlug,
        data: { _status: 'published', title: 'forked' },
      })
    }

    for (let index = 0; index < 2; index++) {
      const doc = await payload.create({
        depth: 0,
        user: editor,
        branch,
        collection: pagesSlug,
        data: { _status: 'published', title: `branch only ${index}` },
      })

      branchDocs.push(doc.id)
    }

    await payload.delete({
      depth: 0,
      user: editor,
      id: mainDocs[9]!,
      branch,
      collection: pagesSlug,
    })

    const many = await measure(() =>
      payload.find({ depth: 0, user: editor, branch, collection: pagesSlug, pagination: false }),
    )
    const one = await measure(() =>
      payload.find({
        depth: 0,
        user: editor,
        branch,
        collection: pagesSlug,
        limit: 1,
        pagination: false,
      }),
    )
    const manyDrafts = await measure(() =>
      payload.find({
        depth: 0,
        user: editor,
        branch,
        collection: pagesSlug,
        draft: true,
        pagination: false,
      }),
    )

    const page = await payload.find({
      depth: 0,
      user: editor,
      branch,
      collection: pagesSlug,
      pagination: false,
    })

    record({ branch: many, label: 'find — 11 documents on a branch (mixed)' })
    record({ branch: manyDrafts, label: 'find (drafts) — 11 documents on a branch' })

    // Scoped to this test's own documents; earlier tests in the file leave pages behind.
    const mine = new Set([...mainDocs, ...branchDocs].map(String))
    const visible = page.docs.filter((doc) => mine.has(String(doc.id)))

    // 10 main rows read through, minus the tombstoned one, plus 2 the branch created. The 3
    // forks are the branch's copies of documents already counted, not extra rows.
    expect(visible).toHaveLength(11)

    expect(one.calls).toEqual([`find:${branchesSlug}`, `find:${pagesSlug}`])
    expect(many.calls).toEqual(one.calls)
    expect(manyDrafts.calls).toEqual([`find:${branchesSlug}`, `queryDrafts:${pagesSlug}`])

    for (const id of [...mainDocs, ...branchDocs]) {
      await payload
        .delete({ user: editor, id, branch: false, collection: pagesSlug })
        .catch(() => {})
    }
  })

  test('should not load a manifest for database-native reads', async () => {
    const req = await createPayloadRequest({ branch, payload, user: editor })

    const shared = await measure(async () => {
      await payload.find({ depth: 0, branch, collection: postsSlug, pagination: false, req })
      await payload.find({ depth: 0, branch, collection: pagesSlug, pagination: false, req })
      await payload.find({ depth: 0, branch, collection: postsSlug, pagination: false, req })
    })

    record({ branch: shared, label: 'three reads sharing one request' })

    expect(shared.calls[0]).toBe(`find:${branchesSlug}`)
    expect(shared.calls.filter((call) => call !== `find:${branchesSlug}`)).toEqual([
      `find:${postsSlug}`,
      `find:${pagesSlug}`,
      `find:${postsSlug}`,
    ])
    expect(shared.total).toBeLessThanOrEqual(6)
  })

  test('should cost nothing on a branchable collection read from main', async () => {
    const excluded = await measure(() =>
      payload.find({ depth: 0, user: editor, collection: excludedSlug, pagination: false }),
    )
    const branchable = await measure(() =>
      payload.find({ depth: 0, user: editor, collection: postsSlug, pagination: false }),
    )

    rows.push(
      `| find — excluded vs branchable collection, both on main | ${excluded.total} | ${branchable.total} | +${branchable.total - excluded.total} |`,
    )

    expect(branchable.total).toBe(excluded.total)
  })

  test('should fork once per document and charge later writes less', async () => {
    const doc = await payload.create({
      depth: 0,
      user: editor,
      collection: postsSlug,
      data: { title: 'to fork' },
    })
    const onMainDoc = await payload.create({
      depth: 0,
      user: editor,
      collection: postsSlug,
      data: { title: 'main only' },
    })

    const mainWrite = await measure(() =>
      payload.update({
        depth: 0,
        user: editor,
        id: onMainDoc.id,
        collection: postsSlug,
        data: { title: 'main 2' },
      }),
    )
    const firstWrite = await measure(() =>
      payload.update({
        depth: 0,
        user: editor,
        id: doc.id,
        branch,
        collection: postsSlug,
        data: { title: 'fork 1' },
      }),
    )
    const laterWrite = await measure(() =>
      payload.update({
        depth: 0,
        user: editor,
        id: doc.id,
        branch,
        collection: postsSlug,
        data: { title: 'fork 2' },
      }),
    )

    record({ branch: firstWrite, label: 'update — first write on branch (forks)', main: mainWrite })
    record({ branch: laterWrite, label: 'update — later writes on branch', main: mainWrite })

    expect({
      first: firstWrite.total - mainWrite.total,
      firstQueries: firstWrite.calls,
      later: laterWrite.total - mainWrite.total,
      laterQueries: laterWrite.calls,
      // The write first reads an access-filtered document. A first write then creates the
      // shadow, records its change and verifies that pair. Later writes reuse the resolved
      // branch row identity. These reads keep denied or inconsistent writes from changing state.
    }).toMatchObject({ first: 9, later: 4 })
  })

  test('should charge a known amount for create, delete and global writes', async () => {
    const mainCreate = await measure(() =>
      payload.create({ depth: 0, user: editor, collection: postsSlug, data: { title: 'm' } }),
    )
    const branchCreate = await measure(() =>
      payload.create({
        depth: 0,
        user: editor,
        branch,
        collection: postsSlug,
        data: { title: 'b' },
      }),
    )

    record({ branch: branchCreate, label: 'create', main: mainCreate })

    const toDeleteMain = await payload.create({
      depth: 0,
      user: editor,
      collection: postsSlug,
      data: { title: 'd1' },
    })
    const toDeleteBranch = await payload.create({
      depth: 0,
      user: editor,
      collection: postsSlug,
      data: { title: 'd2' },
    })

    const mainDelete = await measure(() =>
      payload.delete({ depth: 0, user: editor, id: toDeleteMain.id, collection: postsSlug }),
    )
    const branchDelete = await measure(() =>
      payload.delete({
        depth: 0,
        user: editor,
        id: toDeleteBranch.id,
        branch,
        collection: postsSlug,
      }),
    )

    record({ branch: branchDelete, label: 'delete (tombstone on branch)', main: mainDelete })

    // Warm the branch's copy of the global so the steady-state cost is what is measured.
    await payload.updateGlobal({
      depth: 0,
      user: editor,
      slug: headerGlobalSlug,
      branch,
      data: { navLabel: 'warm' },
    })
    await payload.updateGlobal({
      depth: 0,
      user: editor,
      slug: headerGlobalSlug,
      branch,
      data: { navLabel: 'warmer' },
    })

    const mainGlobal = await measure(() =>
      payload.updateGlobal({
        depth: 0,
        user: editor,
        slug: headerGlobalSlug,
        data: { navLabel: 'm' },
      }),
    )
    const branchGlobal = await measure(() =>
      payload.updateGlobal({
        depth: 0,
        user: editor,
        slug: headerGlobalSlug,
        branch,
        data: { navLabel: 'b' },
      }),
    )

    record({ branch: branchGlobal, label: 'updateGlobal — steady state', main: mainGlobal })

    expect({
      create: branchCreate.total - mainCreate.total,
      createQueries: branchCreate.calls,
      delete: branchDelete.total - mainDelete.total,
      deleteQueries: branchDelete.calls,
      global: branchGlobal.total - mainGlobal.total,
      globalQueries: branchGlobal.calls,
      // Branch-created delete safety reads branch reference state before hooks and again after
      // hooks, because hooks can add references before the delete reaches the adapter. The
      // tombstone shares the delete operation's transaction instead of opening its own.
      // A branch global update also checks that the caller can read the target branch.
    }).toMatchObject({ create: 4, delete: 9, global: 3 })

    // A human-readable table of the numbers above; the assertions are what actually guards them.
    fs.writeFileSync(
      '/tmp/branch-perf.md',
      [
        '| Operation | On main | On a branch | Overhead |',
        '| --- | --- | --- | --- |',
        ...rows,
      ].join('\n'),
    )
  })
})
