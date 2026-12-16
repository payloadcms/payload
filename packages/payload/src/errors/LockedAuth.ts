import type { TFunction } from '@payloadcms/translations'

import { en } from '@payloadcms/translations/languages/en'
import { status as httpStatus } from 'http-status'

import { APIError, errorClassId } from './APIError.js'

export class LockedAuth extends APIError {
  static override readonly [errorClassId] = 'LockedAuth'

  constructor(t?: TFunction) {
    super(t ? t('error:userLocked') : en.translations.error.userLocked, httpStatus.UNAUTHORIZED)
    this.name = 'LockedAuth'
  }
}
