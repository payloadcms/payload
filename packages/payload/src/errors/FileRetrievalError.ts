import type { TFunction } from '@payloadcms/translations'

import { httpStatus } from '../utilities/httpStatus.js'
import { APIError, errorClassId } from './APIError.js'

export class FileRetrievalError extends APIError {
  static override readonly [errorClassId] = 'FileRetrievalError'

  constructor(t?: TFunction, message?: string) {
    let msg = t ? t('error:problemUploadingFile') : 'There was a problem while retrieving the file.'

    if (message) {
      msg += ` ${message}`
    }
    super(msg, httpStatus.INTERNAL_SERVER_ERROR)
    this.name = 'FileRetrievalError'
  }
}
