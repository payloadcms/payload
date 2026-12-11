import type { SanitizedCollectionPermission } from '../../auth/types.js'
import type {
  CollectionAdminOptions,
  SanitizedCollectionConfig,
  TypeWithID,
} from '../../collections/config/types.js'
import type { ServerProps } from '../../config/types.js'
import type { PaginatedDocs } from '../../database/types.js'
import type { CollectionPreferences } from '../../preferences/types.js'
import type { QueryPreset } from '../../query-presets/types.js'
import type { ResolvedFilterOptions, Where } from '../../types/index.js'
import type { Column } from '../elements/Table.js'
import type { Data, ViewTypes } from '../types.js'
import type { RelatedDocumentsGrouped } from './hierarchyList.js'

export type CurrentHierarchyItem = {
  /**
   * Whether the current user can update this specific document, including row-level access.
   */
  hasUpdatePermission: boolean
  id: number | string
  title: string
}

export type HierarchyViewData = {
  /**
   * Collections allowed for creation based on parent's collectionSpecific field.
   * Undefined means all related collections are allowed.
   * Always includes the hierarchy collection itself.
   */
  allowedCollections?: Array<{ label: string; slug: string }>
  /** Base filter applied to hierarchy collection queries (e.g., tenant filter) */
  baseFilter?: Where
  /** Breadcrumb trail to the current parent */
  breadcrumbs: Array<{ id: number | string; title: string }>
  /** Children of the current parent (same collection) */
  childrenData: PaginatedDocs
  childrenWhere?: Where
  joinedDocuments?: {
    docs: ({
      _collectionSlug: string
      /** Server-resolved destination. Null disables document navigation. */
      _documentURL?: null | string
      _isLocked?: boolean
      _userEditing?: { id: string }
      id: number | string
    } & Record<string, unknown>)[]
    hasNextPage: boolean
    page: number
    totalDocs: number
  }
  /** The current parent document data (for display and collectionSpecific field access) */
  parent: null | (Record<string, unknown> & TypeWithID)
  /** The parent field name for building queries */
  parentFieldName: string
  /** The parent ID being viewed */
  parentId: null | number | string
  /** Base filters for related collections (keyed by collection slug) */
  relatedBaseFilters?: Record<string, Where>
  /** Related documents grouped by collection */
  relatedDocumentsByCollection: RelatedDocumentsGrouped
}

export type ListViewSlots = {
  AfterList?: React.ReactNode
  AfterListTable?: React.ReactNode
  BeforeList?: React.ReactNode
  BeforeListTable?: React.ReactNode
  Description?: React.ReactNode
  listMenuItems?: React.ReactNode[]
  NoResults?: React.ReactNode
  Table: React.ReactNode | React.ReactNode[]
}

export type ListViewGroup = {
  data: PaginatedDocs
  heading: string
  value: string
}

/**
 * The `ListViewServerPropsOnly` approach is needed to ensure type strictness when injecting component props
 * There is no way to do something like `Omit<ListViewServerProps, keyof ListViewClientProps>`
 * This is because `ListViewClientProps` is a union which is impossible to exclude from
 * Exporting explicitly defined `ListViewServerPropsOnly`, etc. allows for the strictest typing
 */
export type ListViewServerPropsOnly = {
  collectionConfig: SanitizedCollectionConfig
  data: Data
  limit: number
  listPreferences: CollectionPreferences
  listSearchableFields: CollectionAdminOptions['listSearchableFields']
} & ServerProps

export type ListViewServerProps = ListViewClientProps & ListViewServerPropsOnly

export type ListViewClientProps = {
  baseFilter?: Where
  beforeActions?: React.ReactNode[]
  collectionSlug: SanitizedCollectionConfig['slug']
  columnState: Column[]
  /**
   * The selected hierarchy item used to customize the default list header.
   */
  currentHierarchyItem?: CurrentHierarchyItem
  disableBulkDelete?: boolean
  disableBulkEdit?: boolean
  disableQueryPresets?: boolean
  documentLayout?: CollectionPreferences['documentLayout']
  /** Server-resolved grid destinations. A null value disables document navigation. */
  documentURLs?: Record<string, null | string>
  enableRowSelections?: boolean
  /** Resolved icon for document cards without thumbnails. */
  GridIcon?: React.ReactNode
  groupedData?: ListViewGroup[]
  hasCreatePermission: boolean
  hasDeletePermission?: boolean
  hasTrashPermission?: boolean
  /**
   * Hierarchy data used by the hierarchy list view.
   */
  hierarchyData?: HierarchyViewData
  /**
   * @deprecated
   */
  listPreferences?: CollectionPreferences
  /** Resolved collection icon for the move drawer footer. */
  MoveDrawerIcon?: React.ReactNode
  /** Resolved icon displayed in hierarchy Name cells. */
  NameCellIcon?: React.ReactNode
  newDocumentURL: string
  /**
   * @deprecated
   */
  preferenceKey?: string
  queryPreset?: QueryPreset
  queryPresetPermissions?: SanitizedCollectionPermission
  relatedCollectionIcons?: Record<
    string,
    { GridIcon: React.ReactNode; NameCellIcon: React.ReactNode }
  >
  renderedFilters?: Map<string, React.ReactNode>
  resolvedFilterOptions?: Map<string, ResolvedFilterOptions>
  viewType: ViewTypes
} & ListViewSlots

export type ListViewSlotSharedClientProps = {
  collectionSlug: SanitizedCollectionConfig['slug']
  hasCreatePermission: boolean
  hasDeletePermission?: boolean
  hasTrashPermission?: boolean
  newDocumentURL: string
  viewType: ViewTypes
}

// BeforeList
export type BeforeListClientProps = ListViewSlotSharedClientProps
export type BeforeListServerPropsOnly = {} & ListViewServerPropsOnly
export type BeforeListServerProps = BeforeListClientProps & BeforeListServerPropsOnly

// BeforeListTable
export type BeforeListTableClientProps = ListViewSlotSharedClientProps
export type BeforeListTableServerPropsOnly = {} & ListViewServerPropsOnly
export type BeforeListTableServerProps = BeforeListTableClientProps & BeforeListTableServerPropsOnly

// NoResults
export type NoResultsClientProps = ListViewSlotSharedClientProps
export type NoResultsServerPropsOnly = {} & ListViewServerPropsOnly
export type NoResultsServerProps = NoResultsClientProps & NoResultsServerPropsOnly

// AfterList
export type AfterListClientProps = ListViewSlotSharedClientProps
export type AfterListServerPropsOnly = {} & ListViewServerPropsOnly
export type AfterListServerProps = AfterListClientProps & AfterListServerPropsOnly

// AfterListTable
export type AfterListTableClientProps = ListViewSlotSharedClientProps
export type AfterListTableServerPropsOnly = {} & ListViewServerPropsOnly
export type AfterListTableServerProps = AfterListTableClientProps & AfterListTableServerPropsOnly
