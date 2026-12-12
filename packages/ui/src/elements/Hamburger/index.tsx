'use client'
import React from 'react'

import { ChevronIcon } from '../../icons/Chevron/index.js'
import { CloseMenuIcon } from '../../icons/CloseMenu/index.js'
import { MenuIcon } from '../../icons/Menu/index.js'
import { useTranslation } from '../../providers/Translation/index.js'
import './index.scss'

const baseClass = 'hamburger'

export const Hamburger: React.FC<{
  readonly closeIcon?: 'collapse' | 'x'
  readonly isActive?: boolean
}> = (props) => {
  const { t } = useTranslation()
  const { closeIcon = 'x', isActive = false } = props

  return (
    <div aria-hidden="true" className={baseClass}>
      {!isActive && (
        <div className={`${baseClass}__open-icon`} title={t('general:open')}>
          <MenuIcon />
        </div>
      )}
      {isActive && (
        <div
          className={`${baseClass}__close-icon`}
          title={closeIcon === 'collapse' ? t('general:collapse') : t('general:close')}
        >
          {closeIcon === 'x' && <CloseMenuIcon />}
          {closeIcon === 'collapse' && <ChevronIcon direction="left" />}
        </div>
      )}
    </div>
  )
}
