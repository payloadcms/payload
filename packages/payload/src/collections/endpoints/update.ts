import { getTranslation } from '@payloadcms/translations'

import type { PayloadHandler } from '../../config/types.js'

import { getRequestCollection } from '../../utilities/getRequestEntity.js'
import { headersWithCors } from '../../utilities/headersWithCors.js'
import { httpStatus } from '../../utilities/httpStatus.js'
import { parseParams } from '../../utilities/parseParams/index.js'
import { updateOperation } from '../operations/update.js'

export const updateHandler: PayloadHandler = async (req) => {
  const collection = getRequestCollection(req)

  const {
    confirmReferenceIDs,
    depth,
    draft,
    limit,
    overrideLock,
    populate,
    publishAllLocales,
    select,
    sort,
    trash,
    unpublishAllLocales,
    where,
  } = parseParams(req.query)

  const result = await updateOperation({
    collection,
    confirmReferenceIDs,
    data: req.data!,
    depth,
    draft,
    limit,
    overrideLock: overrideLock ?? false,
    populate,
    publishAllLocales,
    req,
    select,
    sort,
    trash,
    unpublishAllLocales,
    where: where!,
  })

  const headers = headersWithCors({
    headers: new Headers(),
    req,
  })

  if (result.errors.length === 0) {
    const message = req.t('general:updatedCountSuccessfully', {
      count: result.docs.length,
      label: getTranslation(
        collection.config.labels[result.docs.length === 1 ? 'singular' : 'plural'],
        req.i18n,
      ),
    })

    return Response.json(
      {
        ...result,
        message,
      },
      {
        headers,
        status: httpStatus.OK,
      },
    )
  }

  result.errors = result.errors.map((error) =>
    error.isPublic
      ? error
      : {
          ...error,
          message: 'Something went wrong.',
        },
  )

  const total = result.docs.length + result.errors.length
  const message = req.t('error:unableToUpdateCount', {
    count: result.errors.length,
    label: getTranslation(collection.config.labels[total === 1 ? 'singular' : 'plural'], req.i18n),
    total,
  })

  return Response.json(
    {
      ...result,
      message,
    },
    {
      headers,
      status: result.errors.some((error) => error.code === 'REFERENCE_CONFIRMATION_REQUIRED')
        ? httpStatus.CONFLICT
        : httpStatus.BAD_REQUEST,
    },
  )
}
