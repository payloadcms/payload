'use client'
import { getTranslation } from '@payloadcms/translations'
import { useSearchParams } from 'next/navigation.js'
import * as qs from 'qs-esm'
import React, { Fragment, useState } from 'react'

import { useConfig } from '../../providers/Config/index.js'
import { useLocale, useLocaleLoading } from '../../providers/Locale/index.js'
import { useTranslation } from '../../providers/Translation/index.js'
import { Popup, PopupList } from '../Popup/index.js'
import './index.scss'
import { LocalizerLabel } from './LocalizerLabel/index.js'

const baseClass = 'localizer'

export const Localizer: React.FC<{
  className?: string
}> = (props) => {
  const { className } = props
  const {
    config: { localization },
  } = useConfig()

  const searchParams = useSearchParams()

  // `useSearchParams` can be stale because `ListQueryProvider` updates the URL with
  // `window.history.pushState`, so the query is read from `window.location` when the menu opens
  const [searchWhenOpened, setSearchWhenOpened] = useState<null | string>(null)

  const { setLocaleIsLoading } = useLocaleLoading()

  const { i18n } = useTranslation()
  const locale = useLocale()

  if (localization) {
    const { locales } = localization

    return (
      <div className={[baseClass, className].filter(Boolean).join(' ')}>
        <Popup
          button={<LocalizerLabel />}
          horizontalAlign="right"
          onToggleClose={() => setSearchWhenOpened(null)}
          onToggleOpen={() => setSearchWhenOpened(window.location.search)}
          render={({ close }) => (
            <PopupList.ButtonGroup>
              {locales.map((localeOption) => {
                const localeOptionLabel = getTranslation(localeOption.label, i18n)
                const isActive = locale.code === localeOption.code

                // Rendered as links so `LeaveWithoutSaving` can intercept the navigation
                // when the document has unsaved changes
                const localeURL = qs.stringify(
                  {
                    ...qs.parse(searchWhenOpened ?? searchParams.toString(), {
                      depth: 10,
                      ignoreQueryPrefix: true,
                    }),
                    locale: localeOption.code,
                  },
                  { addQueryPrefix: true },
                )

                return (
                  <PopupList.Button
                    active={isActive}
                    disabled={isActive}
                    href={localeURL}
                    key={localeOption.code}
                    onClick={() => {
                      setLocaleIsLoading(true)
                      close()
                    }}
                  >
                    {localeOptionLabel !== localeOption.code ? (
                      <Fragment>
                        {localeOptionLabel}
                        &nbsp;
                        <span
                          className={`${baseClass}__locale-code`}
                          data-locale={localeOption.code}
                        >
                          {`(${localeOption.code})`}
                        </span>
                      </Fragment>
                    ) : (
                      <span className={`${baseClass}__locale-code`} data-locale={localeOption.code}>
                        {localeOptionLabel}
                      </span>
                    )}
                  </PopupList.Button>
                )
              })}
            </PopupList.ButtonGroup>
          )}
          showScrollbar
          size="large"
        />
      </div>
    )
  }

  return null
}
