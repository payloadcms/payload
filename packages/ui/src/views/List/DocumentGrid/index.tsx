'use client'

import type { ViewTypes } from 'payload'

import React from 'react'

import { CardGrid } from '../../../elements/CardGrid/index.js'
import { CollectionIcon } from '../../../elements/CollectionIcon/index.js'
import { DocumentCard } from '../../../elements/DocumentCard/index.js'
import { useListDrawerContext } from '../../../elements/ListDrawer/Provider.js'
import { useTableID } from '../../../elements/Table/TableIdentity.js'
import { useSelection } from '../../../providers/Selection/index.js'
import { getDocumentThumbnail } from '../../../utilities/getDocumentThumbnail.js'
import { getDocumentListItemURL } from '../getDocumentListItemURL.js'

type DocumentGridProps = {
  readonly adminRoute: string
  readonly collectionLabel: string
  readonly collectionSlug: string
  readonly docs: Record<string, unknown>[]
  readonly documentURLs?: Record<string, null | string>
  readonly enableRowSelections?: boolean
  readonly hierarchyParentFieldName?: string
  readonly id?: string
  readonly useAsThumbnail?: string
  readonly useAsTitle?: string
  readonly viewType?: ViewTypes
}

const getDocumentID = (doc: Record<string, unknown>): string => {
  const id = doc.id

  return typeof id === 'string' || typeof id === 'number' ? String(id) : ''
}

const getDocumentTitle = ({
  doc,
  useAsTitle,
}: {
  doc: Record<string, unknown>
  useAsTitle?: string
}) => {
  const value = useAsTitle ? doc[useAsTitle] : undefined

  return typeof value === 'string' || typeof value === 'number' ? String(value) : getDocumentID(doc)
}

export const DocumentGrid: React.FC<DocumentGridProps> = ({
  id,
  adminRoute,
  collectionLabel,
  collectionSlug,
  docs,
  documentURLs,
  enableRowSelections = true,
  hierarchyParentFieldName,
  useAsThumbnail,
  useAsTitle,
  viewType,
}) => {
  const { selected, setSelection } = useSelection()
  const { isInDrawer, onSelect: onDrawerSelect } = useListDrawerContext()
  const gridID = useTableID(id ?? `payload-table-${collectionSlug}`)

  return (
    <CardGrid
      ariaLabel={collectionLabel}
      getItemClassName={(doc) => {
        const id = doc.id

        return (typeof id === 'string' || typeof id === 'number') && selected.get(id)
          ? 'card-grid__item--selected'
          : undefined
      }}
      getKey={getDocumentID}
      id={gridID}
      items={docs}
      renderItem={(doc) => {
        const id = doc.id
        const documentID = getDocumentID(doc)
        const thumbnailSrc = getDocumentThumbnail({ doc, useAsThumbnail })
        const title = getDocumentTitle({ doc, useAsTitle })

        return (
          <DocumentCard
            href={
              isInDrawer
                ? undefined
                : documentURLs && documentID in documentURLs
                  ? documentURLs[documentID]
                  : getDocumentListItemURL({
                      adminRoute,
                      collectionSlug,
                      documentID,
                      hierarchyParentFieldName,
                      viewType,
                    })
            }
            isSelected={
              (typeof id === 'string' || typeof id === 'number') && Boolean(selected.get(id))
            }
            onSelect={
              isInDrawer
                ? onDrawerSelect
                  ? () => onDrawerSelect({ collectionSlug, doc })
                  : undefined
                : enableRowSelections && (typeof id === 'string' || typeof id === 'number')
                  ? () => setSelection(id)
                  : undefined
            }
            placeholder={<CollectionIcon collectionSlug={collectionSlug} placement="grid-card" />}
            thumbnail={thumbnailSrc ? { alt: title, src: thumbnailSrc } : undefined}
            title={title}
          />
        )
      }}
    />
  )
}
