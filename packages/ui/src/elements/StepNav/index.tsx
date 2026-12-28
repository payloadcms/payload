'use client'

import { getTranslation } from '@payloadcms/translations'
import { formatAdminURL, stripTrailingSlash } from 'payload/shared'
import React, { Fragment, useEffect, useRef, useState } from 'react'

import type { StepNavItem } from './types.js'

import { useConfig } from '../../providers/Config/index.js'
import { useEmbed } from '../../providers/Embed/index.js'
import { usePathname } from '../../providers/RouterAdapter/index.js'
import { useTranslation } from '../../providers/Translation/index.js'
import { Button } from '../Button/index.js'
import { Popup, PopupList } from '../Popup/index.js'
import { BreadcrumbSwitcher } from './BreadcrumbSwitcher/index.js'
import { StepNavProvider, useStepNav } from './context.js'
import './index.css'

export { SetStepNav } from './SetStepNav.js'

const baseClass = 'step-nav'

const minItemsToCollapse = 4

const StepNav: React.FC<{
  readonly className?: string
}> = ({ className }) => {
  const { i18n, t } = useTranslation()
  const { isEmbedded } = useEmbed()
  const pathname = stripTrailingSlash(usePathname())

  const { stepNav } = useStepNav()

  const {
    config: {
      collections,
      globals,
      routes: { admin },
    },
  } = useConfig()

  const navRef = useRef<HTMLElement>(null)
  const measurerRef = useRef<HTMLDivElement>(null)
  const [isCollapsed, setIsCollapsed] = useState(false)

  const dashboardHref = formatAdminURL({ adminRoute: admin })
  const firstItem = stepNav[0]
  const hasCustomRoot = firstItem && !firstItem.url && React.isValidElement(firstItem.label)
  const activeEntityHref =
    !isEmbedded && firstItem && !hasCustomRoot
      ? (
          [
            ['collections', collections],
            ['globals', globals],
          ] as const
        )
          .flatMap(([segment, entities]) =>
            entities.map(({ slug }) => ({
              href: formatAdminURL({ adminRoute: admin, path: `/${segment}/${slug}` }),
              segment,
            })),
          )
          .find(({ href, segment }) => {
            const entityPath = stripTrailingSlash(href)
            return (
              pathname === entityPath ||
              (segment === 'globals' && pathname.startsWith(`${entityPath}/`))
            )
          })?.href
      : undefined
  const stepNavItems = hasCustomRoot
    ? stepNav
    : [{ label: t('general:dashboard'), url: dashboardHref }, ...stepNav]
  const canCollapse = !hasCustomRoot && stepNavItems.length >= minItemsToCollapse

  // Collapse only when the expanded breadcrumbs (measured via the hidden
  // measurer) can't fit the available width.
  useEffect(() => {
    if (!canCollapse) {
      setIsCollapsed(false)
      return
    }

    const nav = navRef.current
    const measurer = measurerRef.current
    const container = nav?.parentElement

    if (!nav || !measurer || !container) {
      return
    }

    const measure = () => {
      const available = container.clientWidth
      const needed = measurer.getBoundingClientRect().width
      setIsCollapsed(needed - available > 1)
    }

    measure()

    const observer = new ResizeObserver(measure)
    observer.observe(container)

    // A web font finishing loading can change the measured width without the
    // container resizing, so the ResizeObserver alone won't catch it.
    let isEffectActive = true
    void document.fonts?.ready.then(() => {
      if (isEffectActive) {
        measure()
      }
    })

    return () => {
      isEffectActive = false
      observer.disconnect()
    }
  }, [canCollapse, stepNav, i18n, activeEntityHref, t])

  const renderItem = (
    item: StepNavItem,
    { isFirst, isLast }: { isFirst: boolean; isLast: boolean },
  ) => {
    const StepLabel = getTranslation(item.label, i18n)
    const title = typeof StepLabel === 'string' ? StepLabel : undefined
    const isCurrent = item.isCurrent ?? isLast
    const itemClassName = [
      `${baseClass}__item`,
      isLast ? `${baseClass}__last` : undefined,
      isFirst ? `${baseClass}__first` : undefined,
    ]
      .filter(Boolean)
      .join(' ')

    if (item === firstItem && activeEntityHref && typeof StepLabel === 'string') {
      return (
        <span className={`${itemClassName} ${baseClass}__switcher`}>
          <BreadcrumbSwitcher
            currentDestinationHref={
              item.url &&
              stripTrailingSlash(item.url.split(/[?#]/, 1)[0]) ===
                stripTrailingSlash(activeEntityHref)
                ? item.url
                : undefined
            }
            currentHref={activeEntityHref}
            isCurrentPage={isCurrent}
            label={StepLabel}
          />
        </span>
      )
    }

    if (item.url) {
      return (
        <Button
          buttonStyle="ghost"
          className={itemClassName}
          el="link"
          extraButtonProps={{ 'aria-current': isCurrent ? 'page' : false, title }}
          url={item.url}
        >
          {StepLabel}
        </Button>
      )
    }

    return (
      <span aria-current={isCurrent ? 'page' : undefined} className={itemClassName} title={title}>
        {StepLabel}
      </span>
    )
  }

  const separator = <span className={`${baseClass}__separator`}>/</span>

  const shouldCollapse = canCollapse && isCollapsed
  const visibleStartCount = activeEntityHref ? 2 : 1
  const collapsedItems = shouldCollapse ? stepNavItems.slice(visibleStartCount, -1) : []
  const lastItem = stepNavItems[stepNavItems.length - 1]

  return (
    <Fragment>
      <nav
        aria-label={t('general:breadcrumb')}
        className={[baseClass, className].filter(Boolean).join(' ')}
        ref={navRef}
      >
        {shouldCollapse ? (
          <Fragment>
            {stepNavItems.slice(0, visibleStartCount).map((item, index) => (
              <Fragment key={index}>
                {renderItem(item, { isFirst: index === 0, isLast: false })}
                {separator}
              </Fragment>
            ))}
            <Popup
              button="…"
              buttonAriaLabel={t('general:moreOptions')}
              buttonClassName={`${baseClass}__collapsed-toggle`}
              buttonType="custom"
              className={`${baseClass}__collapsed`}
              horizontalAlign="left"
              noBackground
              popupType="menu"
              render={({ close }) => (
                <PopupList.ButtonGroup className={`${baseClass}__collapsed-list`}>
                  {collapsedItems.map((item, i) => (
                    <PopupList.Button
                      ariaCurrent={item.isCurrent ? 'page' : false}
                      href={item.url}
                      key={i}
                      onClick={close}
                    >
                      {getTranslation(item.label, i18n)}
                    </PopupList.Button>
                  ))}
                </PopupList.ButtonGroup>
              )}
              size="fit-content"
              verticalAlign="bottom"
            />
            {separator}
            {renderItem(lastItem, { isFirst: false, isLast: true })}
          </Fragment>
        ) : (
          stepNavItems.map((item, i) => {
            const isLast = stepNavItems.length === i + 1
            const isFirst = i === 0

            return (
              <Fragment key={i}>
                {renderItem(item, { isFirst, isLast })}
                {!isLast && separator}
              </Fragment>
            )
          })
        )}
      </nav>
      {canCollapse ? (
        <span aria-hidden="true" className={`${baseClass}__measurer-clip`} inert>
          <div className={`${baseClass}__measurer`} ref={measurerRef}>
            {stepNavItems.map((item, i) => {
              const isLast = stepNavItems.length === i + 1
              const isFirst = i === 0

              return (
                <Fragment key={i}>
                  {renderItem(item, { isFirst, isLast })}
                  {!isLast && separator}
                </Fragment>
              )
            })}
          </div>
        </span>
      ) : null}
    </Fragment>
  )
}

export { StepNav, StepNavItem, StepNavProvider, useStepNav }
