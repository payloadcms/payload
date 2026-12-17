import type { I18n, I18nClient } from '@payloadcms/translations'

import { TZDateMini as TZDate } from '@date-fns/tz/date/mini'
import { format, formatDistanceToNow, isValid, transpose } from 'date-fns'

export type FormatDateArgs = {
  date: Date | number | string | undefined
  i18n: I18n<unknown, unknown> | I18nClient<unknown>
  pattern: string
  timezone?: string
}

export const formatDate = ({ date, i18n, pattern, timezone }: FormatDateArgs): string => {
  const parsedDate = date === undefined ? undefined : new Date(date)

  if (!parsedDate || !isValid(parsedDate)) {
    return ''
  }

  const theDate = new TZDate(parsedDate)

  if (timezone) {
    const DateWithOriginalTz = TZDate.tz(timezone)

    const modifiedDate = theDate.withTimeZone(timezone)

    // Transpose the date to the selected timezone
    const dateWithTimezone = transpose(modifiedDate, DateWithOriginalTz)

    // Transpose the date to the user's timezone - this is necessary because the react-datepicker component insists on displaying the date in the user's timezone
    return i18n.dateFNS
      ? format(dateWithTimezone, pattern, { locale: i18n.dateFNS })
      : `${i18n.t('general:loading')}...`
  }

  return i18n.dateFNS
    ? format(theDate, pattern, { locale: i18n.dateFNS })
    : `${i18n.t('general:loading')}...`
}

type FormatTimeToNowArgs = {
  date: Date | number | string | undefined
  i18n: I18n<unknown, unknown> | I18nClient<unknown>
}

export const formatTimeToNow = ({ date, i18n }: FormatTimeToNowArgs): string => {
  const theDate = typeof date === 'string' ? new Date(date) : date

  if (theDate === undefined || !isValid(theDate)) {
    return ''
  }

  return i18n?.dateFNS ? formatDistanceToNow(theDate, { locale: i18n.dateFNS }) : ''
}
