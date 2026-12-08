'use client'
import type { SanitizedConfig } from 'payload'

import { formatAdminURL } from 'payload/shared'
import React from 'react'

import { useDocumentInfo } from '../../../../providers/DocumentInfo/index.js'
import {
  useParams,
  usePathname,
  useSearchParams,
} from '../../../../providers/RouterAdapter/index.js'
import { useTranslation } from '../../../../providers/Translation/index.js'
import { Button } from '../../../Button/index.js'

export const DocumentTabLink: React.FC<{
  adminRoute: SanitizedConfig['routes']['admin']
  ariaLabel?: string
  baseClass: string
  children?: React.ReactNode
  href: string
  isActive?: boolean
  newTab?: boolean
}> = ({
  adminRoute,
  ariaLabel,
  baseClass,
  children,
  href: hrefFromProps,
  isActive: isActiveFromProps,
  newTab,
}) => {
  const { versionCount } = useDocumentInfo()
  const { t } = useTranslation()
  const accessibleLabel =
    ariaLabel && hrefFromProps === '/versions' && versionCount
      ? t('version:versionsCount', { count: versionCount, label: ariaLabel })
      : ariaLabel
  const pathname = usePathname()
  const params = useParams()

  const searchParams = useSearchParams()

  const locale = searchParams.get('locale')

  const [entityType, entitySlug, segmentThree, segmentFour, ...rest] = params.segments || []
  const isCollection = entityType === 'collections'

  let docPath = formatAdminURL({
    adminRoute,
    path: `/${isCollection ? 'collections' : 'globals'}/${entitySlug}`,
  })

  if (isCollection) {
    if (segmentThree === 'trash' && segmentFour) {
      docPath += `/trash/${segmentFour}`
    } else if (segmentThree) {
      docPath += `/${segmentThree}`
    }
  }

  const href = `${docPath}${hrefFromProps}`
  // separated the two so it doesn't break checks against pathname
  const hrefWithLocale = `${href}${locale ? `?locale=${locale}` : ''}`

  const isActive =
    (href === docPath && pathname === docPath) ||
    (href !== docPath && pathname.startsWith(href)) ||
    isActiveFromProps

  const isLink = !isActive || href !== pathname

  return (
    <Button
      aria-label={accessibleLabel}
      buttonStyle={isActive ? 'pill' : 'ghost'}
      className={[baseClass, isActive && `${baseClass}--active`].filter(Boolean).join(' ')}
      disabled={isActive}
      el={isLink ? 'link' : 'div'}
      extraButtonProps={{ role: !isLink && accessibleLabel ? 'group' : undefined }}
      margin={false}
      newTab={newTab}
      size="medium"
      to={!isActive || href !== pathname ? hrefWithLocale : undefined}
    >
      {accessibleLabel ? <span aria-hidden="true">{children}</span> : children}
    </Button>
  )
}
