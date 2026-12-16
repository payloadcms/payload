import type { PayloadHandler } from '../../config/types.js'

import { getRequestCollectionWithID } from '../../utilities/getRequestEntity.js'
import { headersWithCors } from '../../utilities/headersWithCors.js'
import { parseParams } from '../../utilities/parseParams/index.js'
import { restoreFileVersionOperation } from '../operations/restoreFileVersion.js'

export const restoreFileVersionHandler: PayloadHandler = async (req) => {
  const { id, collection } = getRequestCollectionWithID(req)
  const { depth } = parseParams(req.query)
  const locale = req.searchParams.get('locale') ?? undefined
  const doc = await restoreFileVersionOperation({ id, collection, depth, locale, req })
  return Response.json(
    { ...doc, message: req.t('version:restoredSuccessfully') },
    { headers: headersWithCors({ headers: new Headers(), req }) },
  )
}
