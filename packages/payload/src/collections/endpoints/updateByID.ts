import type { PayloadHandler } from '../../config/types.js'

import { getRequestCollectionWithID } from '../../utilities/getRequestEntity.js'
import { headersWithCors } from '../../utilities/headersWithCors.js'
import { httpStatus } from '../../utilities/httpStatus.js'
import { parseParams } from '../../utilities/parseParams/index.js'
import { updateByIDOperation } from '../operations/updateByID.js'

export const updateByIDHandler: PayloadHandler = async (req) => {
  const { id, collection } = getRequestCollectionWithID(req)

  const {
    autosave,
    confirmReferences,
    depth,
    draft,
    overrideLock,
    populate,
    publishAllLocales,
    select,
    trash,
    unpublishAllLocales,
  } = parseParams(req.query)

  const doc = await updateByIDOperation({
    id,
    autosave,
    collection,
    confirmReferences,
    data: req.data!,
    depth,
    draft,
    overrideLock: overrideLock ?? false,
    populate,
    publishAllLocales,
    req,
    select,
    trash,
    unpublishAllLocales,
  })

  let message = req.t('general:updatedSuccessfully')

  if (draft) {
    message = req.t('version:draftSavedSuccessfully')
  }
  if (autosave) {
    message = req.t('version:autosavedSuccessfully')
  }

  return Response.json(
    {
      doc,
      message,
    },
    {
      headers: headersWithCors({
        headers: new Headers(),
        req,
      }),
      status: httpStatus.OK,
    },
  )
}
