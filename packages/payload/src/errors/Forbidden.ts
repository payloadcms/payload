import type { TFunction } from '@payloadcms/translations'

import { en } from '@payloadcms/translations/languages/en'

import { httpStatus } from '../utilities/httpStatus.js'
import { APIError, errorClassId } from './APIError.js'

export class Forbidden extends APIError {
  static override readonly [errorClassId] = 'Forbidden'

  constructor(t?: TFunction) {
    super(
      t ? t('error:notAllowedToPerformAction') : en.translations.error.notAllowedToPerformAction,
      httpStatus.FORBIDDEN,
    )
    this.name = 'Forbidden'
  }
}
