/* eslint-disable no-console */
'use client'

import type { Column, SchedulePublish } from 'payload'

import { TZDateMini as TZDate } from '@date-fns/tz/date/mini'
import { getTranslation } from '@payloadcms/translations'
import { endOfDay, isSameDay, startOfDay } from 'date-fns'
import { transpose } from 'date-fns/transpose'
import React, { useCallback, useMemo } from 'react'
import { toast } from 'sonner'

import type { PublishType, UpcomingEvent } from './types.js'

import { FieldLabel } from '../../../fields/FieldLabel/index.js'
import { Radio } from '../../../fields/RadioGroup/Radio/index.js'
import { useConfig } from '../../../providers/Config/index.js'
import { useDocumentInfo } from '../../../providers/DocumentInfo/index.js'
import { useDocumentTitle } from '../../../providers/DocumentTitle/index.js'
import { useServerFunctions } from '../../../providers/ServerFunctions/index.js'
import { useTranslation } from '../../../providers/Translation/index.js'
import { Banner } from '../../Banner/index.js'
import { Button } from '../../Button/index.js'
import { DatePickerField } from '../../DatePicker/index.js'
import { Drawer } from '../../Drawer/index.js'
import { Gutter } from '../../Gutter/index.js'
import './index.css'
import { ReactSelect } from '../../ReactSelect/index.js'
import { ShimmerEffect } from '../../ShimmerEffect/index.js'
import { Table } from '../../Table/index.js'
import { TimezonePicker } from '../../TimezonePicker/index.js'
import { buildUpcomingColumns } from './buildUpcomingColumns.js'

const baseClass = 'schedule-publish'

type Props = {
  onUpcomingChange?: (hasUpcoming: boolean) => void
  schedulePublishConfig?: SchedulePublish
  slug: string
}

const defaultLocaleOption = {
  label: 'All',
  value: 'all',
}

export const ScheduleDrawer: React.FC<Props> = ({
  slug,
  onUpcomingChange,
  schedulePublishConfig,
}) => {
  const {
    config: {
      admin: {
        dateFormat,
        timezones: { defaultTimezone, supportedTimezones },
      },
      localization,
    },
  } = useConfig()
  const { id, collectionSlug, globalSlug } = useDocumentInfo()
  const { title } = useDocumentTitle()
  const { i18n, t } = useTranslation()
  const { getUpcomingScheduledPublish, schedulePublish } = useServerFunctions()
  const [type, setType] = React.useState<PublishType>('publish')
  const [date, setDate] = React.useState<Date>()
  // Render can't read the current time, so keep it in state and refresh it when the date or
  // timezone changes
  const [now, setNow] = React.useState(() => new Date())
  const [timezone, setTimezone] = React.useState<string>(defaultTimezone)
  const [locale, setLocale] = React.useState<{ label: string; value: string }>(defaultLocaleOption)
  const [processing, setProcessing] = React.useState(false)
  const modalTitle = t('general:schedulePublishFor', { title })
  const [upcoming, setUpcoming] = React.useState<UpcomingEvent[]>()
  const [upcomingColumns, setUpcomingColumns] = React.useState<Column[]>()
  const deleteHandlerRef = React.useRef<((id: number | string) => Promise<void>) | null>(() => null)

  // Get the user timezone so we can adjust the displayed value against it
  const userTimezone = Intl.DateTimeFormat().resolvedOptions().timeZone

  const localeOptions = React.useMemo(() => {
    if (localization) {
      const options = localization.locales.map(({ code, label }) => ({
        label: getTranslation(label, i18n),
        value: code,
      }))

      options.unshift(defaultLocaleOption)

      return options
    }

    return []
  }, [localization, i18n])

  const fetchUpcoming = React.useCallback(async () => {
    const docs = await getUpcomingScheduledPublish({ id, collectionSlug, globalSlug })

    setUpcomingColumns(
      buildUpcomingColumns({
        dateFormat,
        // eslint-disable-next-line @typescript-eslint/no-misused-promises
        deleteHandler: deleteHandlerRef.current,
        docs,
        i18n,
        localization,
        supportedTimezones,
        t,
      }),
    )
    setUpcoming(docs)
    onUpcomingChange?.(docs.length > 0)
  }, [
    collectionSlug,
    globalSlug,
    getUpcomingScheduledPublish,
    i18n,
    dateFormat,
    localization,
    supportedTimezones,
    t,
    id,
    onUpcomingChange,
  ])

  const deleteHandler = React.useCallback(
    async (id: number | string) => {
      try {
        const result = await schedulePublish({
          cancellationErrorMessage: t('error:unspecific'),
          deleteID: id,
        })

        if (
          typeof result === 'object' &&
          result !== null &&
          'error' in result &&
          typeof result.error === 'string'
        ) {
          toast.error(result.error)
          return
        }

        await fetchUpcoming()
        toast.success(t('general:deletedSuccessfully'))
      } catch (err) {
        console.error(err)
        toast.error(t('error:unspecific'))
      }
    },
    [fetchUpcoming, schedulePublish, t],
  )

  React.useEffect(() => {
    deleteHandlerRef.current = deleteHandler
  }, [deleteHandler])

  const handleSave = React.useCallback(async () => {
    if (!date) {
      return toast.error(t('general:noDateSelected'))
    }

    setProcessing(true)

    let localeToPublish: string

    if (typeof locale === 'object' && locale.value !== 'all' && type === 'publish') {
      localeToPublish = locale.value
    }

    try {
      const result = await schedulePublish({
        type,
        date,
        doc: collectionSlug
          ? {
              relationTo: collectionSlug,
              value: String(id),
            }
          : undefined,
        global: globalSlug || undefined,
        localeToPublish,
        timezone,
      })

      if (
        typeof result === 'object' &&
        result !== null &&
        'error' in result &&
        typeof result.error === 'string'
      ) {
        toast.error(result.error)
        return
      }

      setDate(undefined)
      setNow(new Date())
      toast.success(t('version:scheduledSuccessfully'))
      void fetchUpcoming()
    } catch (err) {
      console.error(err)
      toast.error(err.message)
    } finally {
      setProcessing(false)
    }
  }, [
    date,
    locale,
    type,
    t,
    schedulePublish,
    collectionSlug,
    id,
    globalSlug,
    timezone,
    fetchUpcoming,
  ])

  const displayedValue = useMemo(() => {
    if (timezone && userTimezone && date) {
      // Create TZDate instances for the selected timezone and the user's timezone
      // These instances allow us to transpose the date between timezones while keeping the same time value
      const DateWithOriginalTz = TZDate.tz(timezone)
      const DateWithUserTz = TZDate.tz(userTimezone)

      const modifiedDate = new TZDate(date).withTimeZone(timezone)

      // Transpose the date to the selected timezone
      const dateWithTimezone = transpose(modifiedDate, DateWithOriginalTz)

      // Transpose the date to the user's timezone - this is necessary because the react-datepicker component insists on displaying the date in the user's timezone
      const dateWithUserTimezone = transpose(dateWithTimezone, DateWithUserTz)

      return dateWithUserTimezone.toISOString()
    }

    return date
  }, [timezone, date, userTimezone])

  const onChangeDate = useCallback(
    (incomingDate: Date) => {
      setNow(new Date())

      if (timezone && incomingDate) {
        // Create TZDate instances for the selected timezone
        const tzDateWithUTC = TZDate.tz(timezone)

        // Creates a TZDate instance for the user's timezone  — this is default behaviour of TZDate as it wraps the Date constructor
        const dateToUserTz = new TZDate(incomingDate)

        // Transpose the date to the selected timezone
        const dateWithTimezone = transpose(dateToUserTz, tzDateWithUTC)

        setDate(dateWithTimezone || null)
      } else {
        setDate(incomingDate || null)
      }
    },
    [setDate, timezone],
  )

  React.useEffect(() => {
    if (!upcoming) {
      const fetchInitialUpcoming = async () => {
        await fetchUpcoming()
      }

      void fetchInitialUpcoming()
    }
  }, [upcoming, fetchUpcoming])

  // The picker displays selected-zone wall times in the browser's timezone.
  const displayedNow = useMemo(
    () => (timezone ? transpose(new TZDate(now, timezone), TZDate.tz(userTimezone)) : now),
    [now, timezone, userTimezone],
  )

  const minTime = useMemo(() => {
    if (!displayedValue || isSameDay(displayedValue, displayedNow)) {
      return displayedNow
    }

    return startOfDay(displayedNow)
  }, [displayedValue, displayedNow])

  return (
    <Drawer className={baseClass} slug={slug} title={modalTitle}>
      <Gutter className={`${baseClass}__scheduler`}>
        <div className={`${baseClass}__section`}>
          <FieldLabel label={t('version:scheduleAs')} required />
          <ul className={`${baseClass}__type`}>
            <li>
              <Radio
                id={`${slug}-type`}
                isSelected={type === 'publish'}
                onChange={() => setType('publish')}
                option={{ label: t('version:published'), value: 'publish' }}
                path={`${slug}-type`}
                readOnly={processing}
              />
            </li>
            <li>
              <Radio
                id={`${slug}-type`}
                isSelected={type === 'unpublish'}
                onChange={() => setType('unpublish')}
                option={{ label: t('version:draft'), value: 'unpublish' }}
                path={`${slug}-type`}
                readOnly={processing}
              />
            </li>
          </ul>
        </div>
        <div className={`${baseClass}__section`}>
          <FieldLabel label={t('general:time')} path={'time'} required />
          <DatePickerField
            id="time"
            maxTime={endOfDay(displayedNow)}
            minDate={displayedNow}
            minTime={minTime}
            onChange={(e) => onChangeDate(e)}
            overrides={{ openToDate: displayedValue ? undefined : displayedNow }}
            pickerAppearance="dayAndTime"
            readOnly={processing}
            timeFormat={schedulePublishConfig?.timeFormat}
            timeIntervals={schedulePublishConfig?.timeIntervals ?? 5}
            value={displayedValue}
          />
          {supportedTimezones.length > 0 && (
            <TimezonePicker
              id={`timezone-picker`}
              onChange={(newTimezone) => {
                setTimezone(newTimezone)
                setNow(new Date())
              }}
              options={supportedTimezones}
              selectedTimezone={timezone}
            />
          )}
        </div>
        {localeOptions.length > 0 && type === 'publish' && (
          <div className={`${baseClass}__section`}>
            <FieldLabel label={t('localization:localeToPublish')} />
            <ReactSelect
              onChange={(e) => setLocale(e as { label: string; value: string })}
              options={localeOptions}
              value={locale}
            />
          </div>
        )}
        <div className={`${baseClass}__actions`}>
          <Button
            buttonStyle="primary"
            disabled={processing}
            id="scheduled-publish-save"
            onClick={handleSave}
            type="button"
          >
            {t('general:save')}
          </Button>
          {processing ? <span>{t('general:saving')}</span> : null}
        </div>
      </Gutter>
      <Gutter className={`${baseClass}__upcoming`}>
        <h4>{t('general:upcomingEvents')}</h4>
        {!upcoming && <ShimmerEffect />}
        {upcoming?.length === 0 && <Banner>{t('general:noUpcomingEventsScheduled')}</Banner>}
        {upcoming?.length > 0 && (
          <Table appearance="condensed" columns={upcomingColumns} data={upcoming} />
        )}
      </Gutter>
    </Drawer>
  )
}
