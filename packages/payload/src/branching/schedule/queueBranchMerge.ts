import type { PayloadRequest } from '../../types/index.js'

import { APIError } from '../../errors/index.js'
import { commitTransaction } from '../../utilities/commitTransaction.js'
import { initTransaction } from '../../utilities/initTransaction.js'
import { killTransaction } from '../../utilities/killTransaction.js'
import { branchesCollectionSlug } from '../types.js'

/** Keep the branch locked until the queued job is visible to other requests. */
export const queueBranchMerge = async <T>({
  branch,
  createJob,
  req,
}: {
  branch: string
  createJob: () => Promise<T>
  req: PayloadRequest
}): Promise<T> => {
  const shouldCommit = await initTransaction(req)

  try {
    // Compete with beginBranchMerge for the same branch before inserting the job.
    const row = await req.payload.db.updateOne({
      branch: false,
      collection: branchesCollectionSlug,
      data: { updatedAt: new Date().toISOString() },
      options: { atomic: true },
      req,
      where: {
        and: [{ name: { equals: branch } }, { status: { in: ['open', 'merged'] } }],
      },
    })

    if (!row) {
      throw new APIError('This branch is already being merged or is not open.', 409)
    }

    const job = await createJob()

    if (shouldCommit) {
      await commitTransaction(req)
    }

    return job
  } catch (error) {
    if (shouldCommit) {
      await killTransaction(req)
    }
    throw error
  }
}
