'use client'

import React from 'react'

import type { UpcomingBranchMerge } from '../../../utilities/scheduleMergeHandler.js'
import type { SummarizableChange } from '../../ChangeSummary/index.js'
import type { MergeMode } from '../types.js'

import { CheckboxInput } from '../../../fields/Checkbox/Input.js'
import { FieldLabel } from '../../../fields/FieldLabel/index.js'
import { Radio } from '../../../fields/RadioGroup/Radio/index.js'
import { useTranslation } from '../../../providers/Translation/index.js'
import { Button } from '../../Button/index.js'
import { ChangeSummary } from '../../ChangeSummary/index.js'
import { DatePickerField } from '../../DatePicker/index.js'
import { Link } from '../../Link/index.js'

const baseClass = 'merge-branch-modal'

export const MergeBranchForm: React.FC<{
  canCloseBranch: boolean
  closeBranch: boolean
  dismiss: () => void
  isMerging: boolean
  isScheduled: boolean
  isScheduling: boolean
  mode: MergeMode
  onCancelScheduledMerge: (deleteID: number | string) => Promise<void>
  onCloseBranchChange: () => void
  onModeChange: (mode: MergeMode) => void
  onScheduledForChange: (date?: Date) => void
  reviewURL?: string
  scheduledFor?: Date
  summary: string
  summaryChanges: null | SummarizableChange[]
  upcoming: UpcomingBranchMerge[]
}> = ({
  canCloseBranch,
  closeBranch,
  dismiss,
  isMerging,
  isScheduled,
  isScheduling,
  mode,
  onCancelScheduledMerge,
  onCloseBranchChange,
  onModeChange,
  onScheduledForChange,
  reviewURL,
  scheduledFor,
  summary,
  summaryChanges,
  upcoming,
}) => {
  const { t } = useTranslation()
  const scheduledForID = React.useId()
  const [minDate] = React.useState(() => new Date())
  const modeOptions = [
    { label: t('branching:mergeNow'), value: 'now' as const },
    { label: t('branching:scheduleMerge'), value: 'schedule' as const },
  ]

  return (
    <React.Fragment>
      <div className={`${baseClass}__intro`}>
        <p className={`${baseClass}__summary`}>{summary}</p>
        {summaryChanges && <ChangeSummary changes={summaryChanges} showOperations />}

        {reviewURL && !isMerging && (
          <Link className={`${baseClass}__review`} href={reviewURL} onClick={dismiss}>
            {t('branching:mergeOnlySelected')}
          </Link>
        )}
      </div>

      <div className={`${baseClass}__modes`}>
        {modeOptions.map((option) => (
          <Radio
            id={`merge-mode-${option.value}`}
            isSelected={mode === option.value}
            key={option.value}
            onChange={() => onModeChange(option.value)}
            option={option}
            path="merge-mode"
            readOnly={isMerging || (isScheduled && option.value === 'now')}
          />
        ))}
      </div>

      {mode === 'schedule' && (
        <div className={`${baseClass}__schedule`}>
          <div className={`${baseClass}__schedule-field`}>
            <FieldLabel htmlFor={scheduledForID} label={t('general:time')} required />
            <DatePickerField
              minDate={minDate}
              onChange={(value) => onScheduledForChange(value ?? undefined)}
              overrides={{ id: scheduledForID, required: true }}
              pickerAppearance="dayAndTime"
              readOnly={isScheduling}
              value={scheduledFor}
            />
          </div>
          <p className={`${baseClass}__schedule-help`}>{t('branching:scheduleMergeHelp')}</p>

          {upcoming.length > 0 && (
            <div className={`${baseClass}__upcoming`}>
              <h4 className={`${baseClass}__upcoming-title`}>{t('branching:scheduledMerges')}</h4>
              <ul className={`${baseClass}__upcoming-list`}>
                {upcoming.map((event) => (
                  <li className={`${baseClass}__upcoming-row`} key={String(event.id)}>
                    <span>
                      {event.waitUntil
                        ? new Date(event.waitUntil).toLocaleString(undefined, {
                            dateStyle: 'medium',
                            timeStyle: 'short',
                          })
                        : t('general:noDateSelected')}
                    </span>
                    <Button
                      buttonStyle="ghost"
                      className={`${baseClass}__upcoming-cancel`}
                      disabled={isScheduling}
                      onClick={() => void onCancelScheduledMerge(event.id)}
                    >
                      {t('general:cancel')}
                    </Button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}

      {canCloseBranch && (
        <div className={`${baseClass}__close-branch`}>
          <CheckboxInput
            checked={closeBranch}
            id="merge-close-branch"
            label={t('branching:closeBranchAfterMerge')}
            onToggle={onCloseBranchChange}
            readOnly={isMerging}
          />
          <p className={`${baseClass}__close-branch-help`}>
            {closeBranch ? t('branching:closeBranchHelpOn') : t('branching:closeBranchHelpOff')}
          </p>
        </div>
      )}
    </React.Fragment>
  )
}
