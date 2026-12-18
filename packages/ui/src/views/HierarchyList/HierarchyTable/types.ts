import type { PaginatedDocs, User } from 'payload'

export type RelatedGroup = {
  collectionSlug: string
  data: PaginatedDocs
  fieldName: string
  hasMany: boolean
  label: string
}

export type TableRow = {
  [key: string]: unknown
  _collectionLabel: string
  _collectionSlug: string
  _documentURL?: null | string
  _hasChildren?: boolean
  _isLocked?: boolean
  _userEditing?: User
  id: number | string
}

export const baseClass = 'hierarchy-tables'
