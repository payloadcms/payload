import type { PayloadRequest, Where } from 'payload'

import { combineQueries, executeAccess, isBranchProjectionActive } from 'payload'
import { forkDocument } from 'payload/internal'

export async function deleteSearchIndexes({
  overrideAccess,
  req,
  searchSlug,
  where,
}: {
  overrideAccess: boolean
  req: PayloadRequest
  searchSlug: string
  where: Where
}) {
  if (req.transactionID && isBranchProjectionActive({ collectionSlug: searchSlug, req })) {
    const deleteAccess =
      overrideAccess ||
      (await executeAccess(
        { slug: searchSlug, req },
        req.payload.collections[searchSlug]!.config.access.delete,
      ))
    const { docs } = await req.payload.find({
      collection: searchSlug,
      depth: 0,
      overrideAccess,
      pagination: false,
      req,
      select: { id: true },
      where: combineQueries(where, deleteAccess),
    })
    for (const { id } of docs) {
      await forkDocument({ id, collectionSlug: searchSlug, req, useAmbientTransaction: true })
    }
  }
  const result = await req.payload.delete({
    collection: searchSlug,
    depth: 0,
    overrideAccess,
    req,
    where,
  })
  if (result.errors.length) {
    throw new Error(result.errors[0]!.message)
  }
}
