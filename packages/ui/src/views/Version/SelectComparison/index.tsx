'use client'

import React, { memo, useCallback, useMemo } from 'react'

import type { CompareOption } from '../Default/types.js'
import type { Props } from './types.js'

import { ReactSelect } from '../../../elements/ReactSelect/index.js'
import { fieldBaseClass } from '../../../fields/shared/index.js'
import { useConfig } from '../../../providers/Config/index.js'
import { useTranslation } from '../../../providers/Translation/index.js'
import { formatDate } from '../../../utilities/formatDocTitle/formatDateTitle.js'
import './index.css'
import { useVersionDrawer } from './VersionDrawer/index.js'

const baseClass = 'compare-version'

export const SelectComparison: React.FC<Props> = memo((props) => {
  const {
    collectionSlug,
    docID,
    globalSlug,
    onChange: onChangeFromProps,
    versionFromID,
    versionFromOptions,
  } = props
  const { i18n, t } = useTranslation()
  const {
    config: {
      admin: { dateFormat },
    },
  } = useConfig()

  const { Drawer, openDrawer } = useVersionDrawer({ collectionSlug, docID, globalSlug })

  const options = useMemo(() => {
    return [
      ...versionFromOptions.map((option) => ({
        ...option,
        plainTextLabel: [
          option.plainTextLabel || (typeof option.label === 'string' ? option.label : option.value),
          option.updatedAt ? formatDate({ date: option.updatedAt, i18n, pattern: dateFormat }) : '',
          option.publishedLocaleLabel,
        ]
          .filter(Boolean)
          .join(' '),
      })),
      {
        label: <span className={`${baseClass}-moreVersions`}>{t('version:moreVersions')}</span>,
        plainTextLabel: t('version:moreVersions'),
        value: 'more',
      },
    ]
  }, [dateFormat, i18n, t, versionFromOptions])

  const currentOption = useMemo(
    () => options.find((option) => option.value === versionFromID),
    [options, versionFromID],
  )

  const onChange = useCallback(
    (val: CompareOption) => {
      if (val.value === 'more') {
        openDrawer()
        return
      }
      onChangeFromProps(val)
    },
    [onChangeFromProps, openDrawer],
  )

  return (
    <div className={[fieldBaseClass, baseClass].filter(Boolean).join(' ')}>
      <ReactSelect
        aria-label={t('version:selectVersionToCompare')}
        formatOptionLabel={({ label }: CompareOption) => label}
        getOptionLabel={({ label, plainTextLabel, value }: CompareOption) =>
          plainTextLabel || (typeof label === 'string' ? label : value)
        }
        isClearable={false}
        isSearchable={false}
        onChange={onChange}
        options={options}
        placeholder={t('version:selectVersionToCompare')}
        value={currentOption}
      />
      <Drawer />
    </div>
  )
})
