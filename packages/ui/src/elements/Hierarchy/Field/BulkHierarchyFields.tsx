'use client'

import type { ContextType } from 'react'

import React, { useCallback } from 'react'

import { FieldRendererContext } from '../../../forms/RenderFields/context.js'
import { useConfig } from '../../../providers/Config/index.js'
import { HierarchyFieldClient } from './index.client.js'

// Bulk forms have no document header. Only replace fields that normally render there.
export function BulkHierarchyFields({
  children,
  collectionSlug,
}: {
  children: React.ReactNode
  collectionSlug: string
}) {
  const { getEntityConfig } = useConfig()
  const renderField = useCallback<NonNullable<ContextType<typeof FieldRendererContext>>>(
    ({ field, path, permissions, readOnly }) => {
      if (field.type !== 'relationship' || typeof field.relationTo !== 'string') {
        return
      }

      const hierarchy = getEntityConfig({ collectionSlug: field.relationTo })?.hierarchy
      const relatedCollection = hierarchy ? hierarchy.relatedCollections[collectionSlug] : undefined

      if (relatedCollection?.usesHeaderPicker && relatedCollection.fieldName === path) {
        return (
          <HierarchyFieldClient
            field={field}
            path={path}
            permissions={permissions}
            readOnly={readOnly}
          />
        )
      }
    },
    [collectionSlug, getEntityConfig],
  )

  return <FieldRendererContext value={renderField}>{children}</FieldRendererContext>
}
