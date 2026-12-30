import type { DefaultCellComponentProps } from 'payload'
import type { JSX } from 'react'

import { toWords } from 'payload/shared'
import React, { Fragment } from 'react'

import { useTranslation } from '../../../../providers/Translation/index.js'

/** Operations in the order they are displayed. */
const operations = ['read', 'update', 'delete'] as const

const operationLabels = {
  delete: 'general:delete',
  read: 'general:read',
  update: 'general:update',
} as const

/** Payload's own constraints. A constraint from `queryPresets.constraints` shows its value in words. */
const constraintLabels = {
  everyone: 'general:everyone',
  onlyMe: 'general:onlyMe',
  specificUsers: 'general:specificUsers',
} as const

const isOwnConstraint = (constraint: string): constraint is keyof typeof constraintLabels =>
  constraint in constraintLabels

export const QueryPresetsAccessCell: React.FC<DefaultCellComponentProps> = ({ cellData }) => {
  const { t } = useTranslation()

  return (
    <p>
      {operations.reduce((acc, operation, index) => {
        const operationData = (cellData as JSON)?.[operation]

        if (operationData && operationData.constraint) {
          const { constraint } = operationData
          acc.push(
            <Fragment key={operation}>
              <span>
                <strong>{t(operationLabels[operation])}</strong>:{' '}
                {isOwnConstraint(constraint)
                  ? t(constraintLabels[constraint])
                  : toWords(constraint)}
              </span>
              {index !== operations.length - 1 && ', '}
            </Fragment>,
          )
        }
        return acc
      }, [] as JSX.Element[])}
    </p>
  )
}
