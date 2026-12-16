import type { TFunction } from '@payloadcms/translations'

import { en } from '@payloadcms/translations/languages/en'
import { status as httpStatus } from 'http-status'

import { APIError, errorClassId } from './APIError.js'

export class UnverifiedEmail extends APIError {
  static override readonly [errorClassId] = 'UnverifiedEmail'

  constructor({ t }: { t?: TFunction }) {
    super(
      t ? t('error:unverifiedEmail') : en.translations.error.unverifiedEmail,
      httpStatus.FORBIDDEN,
    )
    this.name = 'UnverifiedEmail'
  }
}
