import type { Data, DefaultDocumentIDType, Operation } from 'payload'
import type React from 'react'
import type { HTMLAttributes } from 'react'

import type { Props as DrawerProps } from '../Drawer/types.js'
import type { DocumentDrawerContextProps } from './Provider.js'

export type DocumentDrawerProps = {
  readonly AfterFields?: React.ReactNode
  /**
   * The slug of the collection to which the document belongs.
   */
  readonly collectionSlug: string
  readonly disableActions?: boolean
  readonly drawerSlug?: string
  /**
   * The ID of the document to be edited.
   * When provided, will be fetched and displayed in the drawer.
   * If omitted, will render the "create new" view for the given collection.
   */
  readonly id?: DefaultDocumentIDType | null
  readonly initialData?: Data
  readonly overrideEntityVisibility?: boolean
  readonly redirectAfterCreate?: boolean
  readonly redirectAfterDelete?: boolean
  readonly redirectAfterDuplicate?: boolean
  readonly redirectAfterRestore?: boolean
} & Pick<DocumentDrawerContextProps, 'onDelete' | 'onDuplicate' | 'onSave'> &
  Pick<DrawerProps, 'Header'>

export type EntityDocumentDrawerProps = {
  /** Scroll to the containing field once the editor has rendered. */
  readonly initialField?: string
} & (
  | ({ collectionSlug?: never; globalSlug: string; id?: never } & Omit<
      DocumentDrawerProps,
      'collectionSlug' | 'id'
    >)
  | ({ globalSlug?: never } & DocumentDrawerProps)
)

export type DocumentTogglerProps = {
  readonly buttonStyle?:
    | 'dashed'
    | 'destructive'
    | 'ghost'
    | 'link'
    | 'pill'
    | 'primary'
    | 'secondary'
  readonly children?: React.ReactNode
  readonly className?: string
  readonly collectionSlug: string
  readonly disabled?: boolean
  readonly drawerSlug?: string
  readonly extraButtonProps?: Record<string, any>
  readonly onClick?: () => void
  readonly operation: Operation
  readonly tooltip?: string
} & Readonly<HTMLAttributes<HTMLButtonElement>>

export type UseDocumentDrawerContext = {
  closeDrawer: () => void
  drawerDepth: number
  drawerSlug: string
  isDrawerOpen: boolean
  openDrawer: () => void
  toggleDrawer: () => void
}

export type UseDocumentDrawer = (
  args: {
    /**
     * Optional custom drawer slug. If provided, this will be used instead of auto-generating one.
     * Useful for ensuring stable slugs in contexts where component remounting can cause issues.
     */
    drawerSlug?: string
  } & Pick<DocumentDrawerProps, 'collectionSlug' | 'id' | 'overrideEntityVisibility'>,
) => [
  // drawer
  React.FC<
    {
      children?: React.ReactNode
    } & Omit<DocumentDrawerProps, 'collectionSlug' | 'operation'>
  >,
  // toggler
  React.FC<
    {
      children?: React.ReactNode
    } & Omit<DocumentTogglerProps, 'collectionSlug' | 'operation'>
  >,
  // context
  UseDocumentDrawerContext,
]
