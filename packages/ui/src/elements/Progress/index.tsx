'use client'
import React from 'react'

import './index.css'

const baseClass = 'progress'

type ProgressName =
  | {
      'aria-label': string
      'aria-labelledby'?: never
    }
  | {
      'aria-label'?: never
      'aria-labelledby': string
    }

export type ProgressProps = {
  className?: string
  /** @default 100 */
  max?: number
  /**
   * How far the task is, from 0 to `max`. Leave it out when the amount is unknown, e.g. before
   * the first bytes are reported or while the server processes a file, to show an indeterminate
   * bar without a value.
   */
  value?: number
  /** Read instead of the percentage, e.g. "2 of 5 files". */
  valueText?: string
} & ProgressName

/**
 * Shows how far a task such as a file upload is, modeled on the Figma Pattern Library's
 * `ProgressPrimitive`. Name what is progressing with `aria-label` or `aria-labelledby`.
 *
 * Not for a measurement within a range, like storage used, which is a meter.
 */
export const Progress: React.FC<ProgressProps> = ({
  'aria-label': ariaLabel,
  'aria-labelledby': ariaLabelledBy,
  className,
  max = 100,
  value,
  valueText,
}) => {
  const isIndeterminate = value === undefined || max <= 0
  const clampedValue = isIndeterminate ? undefined : Math.min(max, Math.max(0, value))

  return (
    <div
      aria-label={ariaLabel}
      aria-labelledby={ariaLabelledBy}
      aria-valuemax={max}
      aria-valuemin={0}
      aria-valuenow={clampedValue}
      aria-valuetext={isIndeterminate ? undefined : valueText}
      className={[baseClass, isIndeterminate && `${baseClass}--indeterminate`, className]
        .filter(Boolean)
        .join(' ')}
      role="progressbar"
    >
      <div
        className={`${baseClass}__fill`}
        style={
          clampedValue === undefined ? undefined : { inlineSize: `${(clampedValue / max) * 100}%` }
        }
      />
    </div>
  )
}
