import type { PayloadRequest, User } from 'payload'

import {
  branchesCollectionSlug,
  createPayloadRequest,
  isolateBranchState,
  MAIN_BRANCH,
  resolveBranch,
} from 'payload'

// Bind queued work to the branch record. A name can be reused after deletion.
export const getJobBranchID = async ({ req }: { req: PayloadRequest }) => {
  const branch = resolveBranch({ req })
  if (branch === MAIN_BRANCH) {
    return undefined
  }
  const doc = await req.payload.findOne({
    collection: branchesCollectionSlug,
    depth: 0,
    overrideAccess: false,
    req,
    where: { name: { equals: branch } },
  })
  if (!doc) {
    throw new Error('Import/export branch is unavailable.')
  }
  return String(doc.id)
}

export const getJobRequest = async ({
  input,
  req,
}: {
  input: { branchID?: string; userCollection?: string; userID?: number | string }
  req: PayloadRequest
}) => {
  if (!input.branchID && resolveBranch({ req }) === MAIN_BRANCH) {
    return req
  }
  const isolated = isolateBranchState({ req })
  let branch: string = MAIN_BRANCH
  if (input.branchID) {
    if (!input.userCollection || !input.userID || !req.payload.config.branching?.enabled) {
      throw new Error('Cannot restore the import/export branch or its requesting user.')
    }
    const user = (await req.payload.findByID({
      id: input.userID,
      collection: input.userCollection,
      depth: 0,
      overrideAccess: true,
    })) as User
    user.collection = input.userCollection
    isolated.user = user
    const doc = await req.payload.findByID({
      id: input.branchID,
      collection: branchesCollectionSlug,
      depth: 0,
      overrideAccess: false,
      user,
    })
    if (typeof doc.name !== 'string' || !doc.name || doc.name === MAIN_BRANCH) {
      throw new Error('Cannot resolve the queued import/export branch.')
    }
    branch = doc.name
  }
  return createPayloadRequest({ branch, payload: req.payload, req: isolated })
}
