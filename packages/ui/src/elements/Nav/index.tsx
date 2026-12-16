import type { PayloadRequest, ServerProps } from 'payload'

import { EntityType } from 'payload'
import { COLLECTIONS_SIDEBAR_TAB_SLUG } from 'payload/shared'
import React from 'react'

import type { EntityToGroup } from '../../utilities/groupNavItems.js'
import type { UserMenuSettingsGroup } from '../UserMenu/SettingsMenu/index.js'

/* eslint-disable payload/no-imports-from-exports-dir -- Server component must reference exports dir for proper client boundary */
import {
  DefaultNavClient,
  NavSidebarToggle,
  NavWrapper,
  SettingsMenuButton,
  UserMenu,
} from '../../exports/client/index.js'
/* eslint-enable payload/no-imports-from-exports-dir */
import { AlignJustifiedIcon } from '../../icons/AlignJustified/index.js'
import { groupNavItems } from '../../utilities/groupNavItems.js'
import { RenderServerComponent } from '../RenderServerComponent/index.js'
import { SidebarTabs } from './SidebarTabs/index.js'
import { sortSidebarTabs } from './SidebarTabs/sortSidebarTabs.js'
import './index.css'

const baseClass = 'nav'

import { getNavPrefs } from './getNavPrefs.js'

export type NavProps = {
  CustomAvatar?: React.ReactNode
  CustomLogoutButton?: React.ReactNode
  req?: PayloadRequest
  settingsItemGroups?: UserMenuSettingsGroup[]
} & ServerProps

export const DefaultNav: React.FC<NavProps> = async (props) => {
  const {
    CustomAvatar,
    CustomLogoutButton,
    documentSubViewType,
    i18n,
    locale,
    params,
    payload,
    permissions,
    req,
    searchParams,
    settingsItemGroups,
    user,
    viewType,
    visibleEntities,
  } = props

  if (!payload?.config) {
    return null
  }

  const {
    admin: {
      components: { afterNav, afterNavLinks, beforeNav, beforeNavLinks, settingsMenu },
    },
    collections,
    globals,
  } = payload.config

  // Group collections and globals for nav display
  // These groups are passed to SidebarTabs -> CollectionsTab to avoid recomputing
  const groups = groupNavItems(
    [
      ...collections
        .filter(({ slug }) => visibleEntities.collections.includes(slug))
        .map(
          (collection) =>
            ({
              type: EntityType.collection,
              entity: collection,
            }) satisfies EntityToGroup,
        ),
      ...globals
        .filter(({ slug }) => visibleEntities.globals.includes(slug))
        .map(
          (global) =>
            ({
              type: EntityType.global,
              entity: global,
            }) satisfies EntityToGroup,
        ),
    ],
    permissions,
    i18n,
  )

  const navPreferences = await getNavPrefs(req)

  const RenderedSettingsMenu =
    settingsMenu && Array.isArray(settingsMenu)
      ? settingsMenu.map((item, index) =>
          RenderServerComponent({
            clientProps: {
              documentSubViewType,
              viewType,
            },
            Component: item,
            importMap: payload.importMap,
            key: `settings-menu-item-${index}`,
            serverProps: {
              i18n,
              locale,
              params,
              payload,
              permissions,
              searchParams,
              user,
            },
          }),
        )
      : []

  const RenderedBeforeNav = RenderServerComponent({
    clientProps: {
      documentSubViewType,
      viewType,
    },
    Component: beforeNav,
    importMap: payload.importMap,
    serverProps: {
      i18n,
      locale,
      params,
      payload,
      permissions,
      searchParams,
      user,
    },
  })

  const RenderedBeforeNavLinks = RenderServerComponent({
    clientProps: {
      documentSubViewType,
      viewType,
    },
    Component: beforeNavLinks,
    importMap: payload.importMap,
    serverProps: {
      i18n,
      locale,
      params,
      payload,
      permissions,
      searchParams,
      user,
    },
  })

  const RenderedAfterNavLinks = RenderServerComponent({
    clientProps: {
      documentSubViewType,
      viewType,
    },
    Component: afterNavLinks,
    importMap: payload.importMap,
    serverProps: {
      i18n,
      locale,
      params,
      payload,
      permissions,
      searchParams,
      user,
    },
  })

  const RenderedAfterNav = RenderServerComponent({
    clientProps: {
      documentSubViewType,
      viewType,
    },
    Component: afterNav,
    importMap: payload.importMap,
    serverProps: {
      i18n,
      locale,
      params,
      payload,
      permissions,
      searchParams,
      user,
    },
  })

  const sidebarTabsConfig = payload.config.admin?.components?.sidebar?.tabs

  // The built-in Collections tab comes first, unless `order` says otherwise
  const allTabs = sortSidebarTabs({
    order: sidebarTabsConfig?.order,
    tabs: [
      {
        slug: COLLECTIONS_SIDEBAR_TAB_SLUG,
        components: {
          Content: (
            <>
              {RenderedBeforeNavLinks}
              <DefaultNavClient groups={groups} navPreferences={navPreferences} />
              {RenderedAfterNavLinks}
            </>
          ),
          Icon: <AlignJustifiedIcon size={24} />,
        },
        label: i18n.t('general:collections'),
      },
      ...(sidebarTabsConfig?.items?.filter((tab) => !tab.disabled) || []),
    ],
  })

  return (
    <NavWrapper
      baseClass={baseClass}
      header={
        <div className={`${baseClass}__header`}>
          <UserMenu
            CustomAvatar={CustomAvatar}
            CustomLogoutButton={CustomLogoutButton}
            settingsItemGroups={settingsItemGroups}
            showTitle
          />
          <NavSidebarToggle baseClass={baseClass} />
        </div>
      }
    >
      {RenderedBeforeNav}
      <nav className={`${baseClass}__wrap`}>
        <SidebarTabs
          documentSubViewType={documentSubViewType}
          i18n={i18n}
          locale={locale}
          navPreferences={navPreferences}
          params={params}
          payload={payload}
          permissions={permissions}
          req={req}
          searchParams={searchParams}
          server={req?.server}
          tabs={allTabs}
          user={user}
          viewType={viewType}
        />
        <div className={`${baseClass}__controls`}>
          <SettingsMenuButton settingsMenu={RenderedSettingsMenu} />
        </div>
      </nav>
      {RenderedAfterNav}
    </NavWrapper>
  )
}
