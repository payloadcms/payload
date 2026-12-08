import type { LabelFunction, StaticLabel } from 'payload'

import './index.css'

import { getTranslation, type I18nClient } from '@payloadcms/translations'
import React, { useId } from 'react'

import { FieldDiffLabel } from '../FieldDiffLabel/index.js'

const baseClass = 'field-diff'

const gutterOffset = 6.5

export const FieldDiffContainer: React.FC<{
  className?: string
  From: React.ReactNode
  i18n: I18nClient
  label: {
    label?: false | LabelFunction | StaticLabel
    locale?: string
  }
  nestingLevel?: number
  To: React.ReactNode
}> = (args) => {
  const {
    className,
    From,
    i18n,
    label: { label, locale },
    nestingLevel = 0,
    To,
  } = args

  const labelID = useId()
  const hasLabel = label !== false && Boolean(label || locale)

  return (
    <div
      aria-labelledby={hasLabel ? labelID : undefined}
      className={`${baseClass}-container${className ? ` ${className}` : ''} nested-level-${nestingLevel}`}
      role={hasLabel ? 'group' : undefined}
    >
      <FieldDiffLabel id={labelID}>
        {locale && <span className={`${baseClass}__locale-label`}>{locale}</span>}
        {label !== false && getTranslation(label || '', i18n)}
      </FieldDiffLabel>
      <div
        className={`${baseClass}-content`}
        style={
          nestingLevel
            ? ({
                '--field-diff-columns': `calc(50% - ${nestingLevel * gutterOffset}px) calc(50% + ${nestingLevel * gutterOffset}px)`,
              } as React.CSSProperties)
            : undefined
        }
      >
        {renderComparisonValue({ label: i18n.t('version:comparingAgainst'), value: From })}
        {renderComparisonValue({ label: i18n.t('version:currentlyViewing'), value: To })}
      </div>
    </div>
  )
}

function renderComparisonValue({ label, value }: { label: string; value: React.ReactNode }) {
  if (
    React.isValidElement<React.HTMLAttributes<HTMLElement>>(value) &&
    typeof value.type === 'string'
  ) {
    return React.cloneElement(value, { 'aria-label': label, role: 'group' })
  }

  return (
    <div aria-label={label} role="group">
      {value}
    </div>
  )
}
