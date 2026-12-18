'use client'
import { Hamburger, useNav, useTranslation } from '@payloadcms/ui'
import React from 'react'

/**
 * @internal
 */
export const NavHamburger: React.FC<{
  baseClass?: string
}> = ({ baseClass }) => {
  const { navOpen, setNavOpen } = useNav()
  const { t } = useTranslation()

  return (
    <button
      aria-label={`${t('general:close')} ${t('general:menu')}`}
      className={`${baseClass}__mobile-close`}
      onClick={() => {
        setNavOpen(false)
      }}
      tabIndex={!navOpen ? -1 : undefined}
      type="button"
    >
      <Hamburger isActive />
    </button>
  )
}
