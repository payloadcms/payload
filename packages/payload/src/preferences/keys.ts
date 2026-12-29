import type { PayloadRequest } from '../types/index.js'

import { generateDocumentKey } from '../utilities/generateDocumentKey.js'

/** The Admin sends this header to detect a session change between tabs. */
export function getPreferenceUserKey({ user }: { user: PayloadRequest['user'] | undefined }) {
  return user
    ? encodeURIComponent(generateDocumentKey({ id: user.id, collectionSlug: user.collection }))
    : 'null'
}

/**
 * Centralized preference keys used throughout Payload admin UI.
 * Import these constants instead of using string literals to prevent typos.
 */

export const PREFERENCE_KEYS = {
  /**
   * Stores dashboard layout configuration
   */
  DASHBOARD_LAYOUT: 'dashboard-layout',

  /**
   * Stores hierarchy tree expand/collapse state per collection
   */
  HIERARCHY_TREE: 'hierarchy-tree',

  /**
   * Stores navigation group collapse/expand state and nav open/closed state
   */
  NAV: 'nav',

  /**
   * Stores active sidebar tab selection
   */
  NAV_SIDEBAR_ACTIVE_TAB: 'nav-sidebar-active-tab',

  /**
   * Stores the documents the user has pinned in the admin
   */
  PINNED_DOCUMENTS: 'pinned-documents',

  /**
   * Stores the documents the user has recently viewed in the admin
   */
  RECENTLY_VIEWED: 'recently-viewed',
} as const
