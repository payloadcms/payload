import type { TFunction } from '@payloadcms/translations'

import { en } from '@payloadcms/translations/languages/en'
import { status as httpStatus } from 'http-status'

import { APIError, errorClassId } from './APIError.js'

export class UnauthorizedError extends APIError {
  static override readonly [errorClassId] = 'UnauthorizedError'

  constructor(t?: TFunction) {
    super(t ? t('error:unauthorized') : en.translations.error.unauthorized, httpStatus.UNAUTHORIZED)
    this.name = 'UnauthorizedError'
  }
}
