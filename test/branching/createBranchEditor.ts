import type { Payload } from 'payload'

/** Create a caller for Local API tests whose config has no seeded users. */
export async function createBranchEditor({ payload }: { payload: Payload }) {
  const editor = await payload.create({
    collection: 'users',
    data: { email: 'branch-editor@example.com', password: 'test' },
    overrideAccess: true,
  })

  return { ...editor, collection: 'users' as const }
}
