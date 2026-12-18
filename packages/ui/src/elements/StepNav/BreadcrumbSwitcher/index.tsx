'use client'

import { getTranslation } from '@payloadcms/translations'
import { formatAdminURL, stripTrailingSlash } from 'payload/shared'
import { Fragment, useRef, useState } from 'react'

import { CheckIcon } from '../../../icons/Check/index.js'
import { ChevronIcon } from '../../../icons/Chevron/index.js'
import { useAuth } from '../../../providers/Auth/index.js'
import { useConfig } from '../../../providers/Config/index.js'
import { useEntityVisibility } from '../../../providers/EntityVisibility/index.js'
import { usePathname } from '../../../providers/RouterAdapter/index.js'
import { useTranslation } from '../../../providers/Translation/index.js'
import { getNavGroups } from '../../../utilities/getNavGroups.js'
import { Button } from '../../Button/index.js'
import { Popup, PopupList } from '../../Popup/index.js'
import { SearchInput } from '../../Search/SearchInput/index.js'
import './index.css'

export function BreadcrumbSwitcher({
  currentDestinationHref,
  currentHref,
  isCurrentPage,
  label,
}: {
  currentDestinationHref?: string
  currentHref: string
  isCurrentPage?: boolean
  label: string
}) {
  const { config } = useConfig()
  const { permissions } = useAuth()
  const { visibleEntities } = useEntityVisibility()
  const { i18n, t } = useTranslation()
  const pathname = stripTrailingSlash(usePathname())
  const [search, setSearch] = useState('')
  const searchRef = useRef<HTMLDivElement>(null)
  const query = search.trim().toLocaleLowerCase(i18n.language)
  const matches = (label: string) => label.toLocaleLowerCase(i18n.language).includes(query)
  const groups = visibleEntities
    ? getNavGroups(permissions, visibleEntities, config, i18n)
        .map(({ entities, label }) => ({
          items: entities
            .map((entity) => ({
              href: formatAdminURL({
                adminRoute: config.routes.admin,
                path: `/${entity.type}/${entity.slug}`,
              }),
              label: getTranslation(entity.label, i18n),
            }))
            .filter(({ label }) => matches(label)),
          label,
        }))
        .filter(({ items }) => items.length > 0)
    : []
  const hasResults = groups.length > 0
  const searchLabel = t('hierarchy:searchLabel', { label: t('general:collections') })

  const renderDestination = ({ href, label }: { href: string; label: string }) => {
    const isCurrent = href === currentHref

    return (
      <PopupList.Button
        ariaCurrent={
          isCurrent
            ? isCurrentPage && stripTrailingSlash(href) === pathname
              ? 'page'
              : 'location'
            : undefined
        }
        href={isCurrent ? (currentDestinationHref ?? href) : href}
        icon={isCurrent ? <CheckIcon size={16} /> : undefined}
        key={href}
      >
        {label}
      </PopupList.Button>
    )
  }

  return (
    <Popup
      caret={false}
      className="breadcrumb-switcher"
      onToggleClose={() => setSearch('')}
      popupAriaLabel={label}
      popupType="dialog"
      portalClassName="breadcrumb-switcher__panel"
      render={() => (
        <>
          {hasResults ? (
            <div aria-label={label} role="menu">
              {groups.map(({ items, label }, index) => (
                <Fragment key={label}>
                  {index > 0 && <PopupList.Divider />}
                  <div aria-label={label} role="group">
                    <PopupList.RadioGroup>
                      <PopupList.GroupLabel label={label} />
                      {items.map(renderDestination)}
                    </PopupList.RadioGroup>
                  </div>
                </Fragment>
              ))}
            </div>
          ) : null}
          <p className="breadcrumb-switcher__empty" role="status">
            {!hasResults ? t('general:noResultsFound') : null}
          </p>
        </>
      )}
      renderButton={({ active, ...buttonProps }) => (
        <Button
          {...buttonProps}
          buttonStyle="ghost"
          className="breadcrumb-switcher__trigger"
          extraButtonProps={{ 'aria-current': isCurrentPage ? 'page' : undefined, title: label }}
          margin={false}
          selected={active}
        >
          <span className="breadcrumb-switcher__label">
            <span>{label}</span>
            <ChevronIcon direction={active ? 'up' : 'down'} size={16} />
          </span>
        </Button>
      )}
      scrollArrows
      scrollHeader={
        <div className="breadcrumb-switcher__search" data-popup-prevent-close ref={searchRef}>
          <SearchInput
            onChange={setSearch}
            onClear={() => {
              setSearch('')
              searchRef.current?.querySelector('input')?.focus()
            }}
            placeholder={searchLabel}
            value={search}
          />
        </div>
      }
    />
  )
}
