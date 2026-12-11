'use client'
import React from 'react'

import { useTranslation } from '../../../providers/Translation/index.js'
import { SidebarToggle } from '../../SidebarToggle/index.js'
import { useNav } from '../context.js'

/**
 * @internal
 */
export const NavSidebarToggle: React.FC<{
  baseClass?: string
}> = ({ baseClass }) => {
  const { navCloseRef, navOpen, setNavOpen } = useNav()
  const { t } = useTranslation()

  return (
    <button
      aria-expanded={navOpen}
      aria-label={t('general:hideSidebar')}
      className={`${baseClass}__close`}
      onClick={() => {
        setNavOpen(false, true)
      }}
      ref={navCloseRef}
      tabIndex={!navOpen ? -1 : undefined}
      type="button"
    >
      <SidebarToggle isActive />
    </button>
  )
}
