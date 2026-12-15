import type { RelationshipFieldServerProps } from 'payload'

import React from 'react'

// eslint-disable-next-line payload/no-imports-from-exports-dir -- Server component must reference exports dir for proper client boundary
import { HierarchyFieldClient } from '../../../exports/client/index.js'

export const HierarchyField: React.FC<RelationshipFieldServerProps> = (props) => {
  return (
    <HierarchyFieldClient
      field={props.clientField}
      path={props.path}
      permissions={props.permissions}
      readOnly={props.readOnly}
      schemaPath={props.schemaPath}
    />
  )
}
