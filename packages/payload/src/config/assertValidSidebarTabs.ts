import type { Config } from './types.js'

import { InvalidConfiguration } from '../errors/index.js'
import { NAV_SIDEBAR_TAB_SLUG } from './sidebarTabs.js'

/**
 * Checks `admin.components.sidebar.tabs`. Run it after hierarchy collections add their tabs,
 * so that their `hierarchy-<slug>` tabs count as known slugs.
 */
export function assertValidSidebarTabs({ config }: { config: Config }): void {
  const tabs = config.admin?.components?.sidebar?.tabs

  if (!tabs) {
    return
  }

  const itemSlugs = (tabs.items ?? []).map(({ slug }) => slug)

  if (itemSlugs.includes(NAV_SIDEBAR_TAB_SLUG)) {
    throw new InvalidConfiguration(
      `\`admin.components.sidebar.tabs.items\` cannot have a tab with the slug "${NAV_SIDEBAR_TAB_SLUG}", because the built-in Collections tab uses it. Give the tab a different slug.`,
    )
  }

  const knownSlugs = new Set([NAV_SIDEBAR_TAB_SLUG, ...itemSlugs])
  const unknownSlugs = (tabs.order ?? []).filter((slug) => !knownSlugs.has(slug))

  if (unknownSlugs.length) {
    throw new InvalidConfiguration(
      `\`admin.components.sidebar.tabs.order\` has slugs that match no tab: ${unknownSlugs.join(', ')}. Use "${NAV_SIDEBAR_TAB_SLUG}", a slug from \`tabs.items\`, or "hierarchy-<collection-slug>" for a hierarchy collection.`,
    )
  }
}
