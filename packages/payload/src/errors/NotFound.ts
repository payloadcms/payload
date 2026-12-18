import type { TFunction } from '@payloadcms/translations'

import { en } from '@payloadcms/translations/languages/en'
import { status as httpStatus } from 'http-status'

import { APIError, errorClassId } from './APIError.js'

export class NotFound extends APIError {
  static override readonly [errorClassId] = 'NotFound'

  constructor(t?: TFunction) {
    super(t ? t('general:notFound') : en.translations.general.notFound, httpStatus.NOT_FOUND)
    this.name = 'NotFound'
  }
}
