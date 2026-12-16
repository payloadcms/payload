import type { TFunction } from '@payloadcms/translations'

import { en } from '@payloadcms/translations/languages/en'
import { status as httpStatus } from 'http-status'

import { APIError, errorClassId } from './APIError.js'

export class FileUploadError extends APIError {
  static override readonly [errorClassId] = 'FileUploadError'

  constructor(t?: TFunction) {
    super(
      t ? t('error:problemUploadingFile') : en.translations.error.problemUploadingFile,
      httpStatus.BAD_REQUEST,
    )
    this.name = 'FileUploadError'
  }
}
