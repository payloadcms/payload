'use client'

import type { ClientConfig, ClientField } from 'payload'

import { fieldIsHiddenOrDisabled, isFieldDisabled } from 'payload/shared'
import React from 'react'

import { InfoIcon } from '../../../icons/Info/index.js'
import { useAccessibility } from '../../../providers/Accessibility/index.js'
import { useConfig } from '../../../providers/Config/index.js'
import { useTranslation } from '../../../providers/Translation/index.js'
import './index.css'

export const RequiredFieldsInfo = ({ fields }: { fields: ClientField[] }) => {
  const { shouldShowHelpTooltips } = useAccessibility()
  const { t } = useTranslation()
  const {
    config: { blocksMap },
  } = useConfig()

  if (!shouldShowHelpTooltips || !hasRequiredFields({ blocksMap, fields })) {
    return null
  }

  return (
    <p className="required-fields-info">
      <span aria-hidden="true" className="required-fields-info__icon">
        <InfoIcon />
      </span>
      <span>{t('general:requiredFields')}</span>
    </p>
  )
}

function hasRequiredFields({
  blocksMap,
  fields,
}: {
  blocksMap: ClientConfig['blocksMap']
  fields: ClientField[]
}): boolean {
  // Block references can be recursive, so only inspect each field list once.
  const visited = new Set<ClientField[]>()
  const visit = ({ fields }: { fields: ClientField[] }): boolean => {
    if (visited.has(fields)) {
      return false
    }
    visited.add(fields)

    return fields.some((field) => {
      if (
        fieldIsHiddenOrDisabled(field) ||
        isFieldDisabled(field, 'field') ||
        field.admin?.hidden
      ) {
        return false
      }
      if ('required' in field && field.required) {
        return true
      }
      if ('fields' in field) {
        return visit({ fields: field.fields })
      }
      if (field.type === 'tabs') {
        return field.tabs.some((tab) => visit({ fields: tab.fields }))
      }
      if (field.type === 'blocks') {
        return field.blocks.some((blockOrSlug) => {
          const block = typeof blockOrSlug === 'string' ? blocksMap[blockOrSlug] : blockOrSlug
          return block ? visit({ fields: block.fields }) : false
        })
      }
      return false
    })
  }

  return visit({ fields })
}
