import type { PayloadHandler } from '../../config/types.js'

import { executeAccess } from '../../auth/executeAccess.js'
import { combineQueries } from '../../database/combineQueries.js'
import { NotFound } from '../../errors/NotFound.js'
import { hasIndexedReferences } from '../../references/confirmation.js'
import { readReferenceTarget } from '../../references/read.js'
import { isReferenceIndexComplete } from '../../references/reindex.js'
import { appendNonTrashedFilter } from '../../utilities/appendNonTrashedFilter.js'
import { getRequestCollectionWithID } from '../../utilities/getRequestEntity.js'
import { headersWithCors } from '../../utilities/headersWithCors.js'
import { getLatestCollectionVersion } from '../../versions/getLatestCollectionVersion.js'

export const referenceConfirmationHandler: PayloadHandler = async (req) => {
  const {
    id,
    collection: { config: collection },
  } = getRequestCollectionWithID(req)
  if (!collection.references) {
    throw new NotFound(req.t)
  }
  const data = req.query?.action === 'trash' ? { deletedAt: new Date().toISOString() } : undefined
  const hasReferences = await hasIndexedReferences({ id, collection, req })
  const deleteAccess = await executeAccess(
    { id, slug: collection.slug, data, hasReferences, req },
    collection.access.delete,
  )
  const updateAccess = data
    ? await executeAccess({ id, slug: collection.slug, data, req }, collection.access.update)
    : true
  await readReferenceTarget({
    overrideAccess: false,
    req,
    target: { id, collection: collection.slug },
  })
  const query = {
    collection: collection.slug,
    locale: req.locale ?? undefined,
    req,
    select: { id: true as const },
    where: appendNonTrashedFilter({
      enableTrash: collection.trash,
      trash: req.query?.trash === 'true',
      where: combineQueries(combineQueries({ id: { equals: id } }, deleteAccess), updateAccess),
    }),
  }
  const target = data
    ? await getLatestCollectionVersion({ id, config: collection, payload: req.payload, query, req })
    : await req.payload.db.findOne(query)
  if (!target) {
    throw new NotFound(req.t)
  }
  return Response.json(
    { confirmationRequired: hasReferences || !(await isReferenceIndexComplete({ req })) },
    {
      headers: headersWithCors({ headers: new Headers({ 'Cache-Control': 'no-store' }), req }),
    },
  )
}
