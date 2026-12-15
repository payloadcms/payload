import type { PayloadHandler } from '../../config/types.js'

import { withUploadSessionFormSave } from '../../uploads/sessions/operations.js'
import { getRequestCollectionWithID } from '../../utilities/getRequestEntity.js'
import { headersWithCors } from '../../utilities/headersWithCors.js'
import { httpStatus } from '../../utilities/httpStatus.js'
import { parseParams } from '../../utilities/parseParams/index.js'
import { updateByIDOperation } from '../operations/updateByID.js'

export const updateByIDHandler: PayloadHandler = async (req) => {
  const { id, collection } = getRequestCollectionWithID(req)

  const {
    autosave,
    depth,
    draft,
    overrideLock,
    populate,
    publishAllLocales,
    select,
    trash,
    unpublishAllLocales,
  } = parseParams(req.query)

  const save = () =>
    updateByIDOperation({
      id,
      autosave,
      collection,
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
  const doc = await withUploadSessionFormSave({ id, collection: collection.config, req, save })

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
