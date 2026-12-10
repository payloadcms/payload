import type { RelationshipFieldServerProps } from 'payload'

import React from 'react'

// eslint-disable-next-line payload/no-imports-from-exports-dir -- Server component must reference exports dir for proper client boundary
import { HierarchyFieldClient } from '../../../exports/client/index.js'
import { renderCollectionIcon } from '../../CollectionIcon/index.server.js'

export const HierarchyField: React.FC<RelationshipFieldServerProps> = (props) => {
  const { clientField, field, payload } = props

  const hierarchySlug = Array.isArray(field.relationTo) ? field.relationTo[0] : field.relationTo
  const hierarchyCollectionConfig = payload.config.collections.find((c) => c.slug === hierarchySlug)
  const renderedIcon = hierarchyCollectionConfig?.hierarchy
    ? renderCollectionIcon({
        collectionConfig: hierarchyCollectionConfig,
        importMap: payload.importMap,
        placement: 'hierarchy-field',
      })
    : undefined

  return (
    <HierarchyFieldClient
      field={clientField}
      Icon={renderedIcon}
      path={props.path}
      permissions={props.permissions}
      readOnly={props.readOnly}
      schemaPath={props.schemaPath}
    />
  )
}
