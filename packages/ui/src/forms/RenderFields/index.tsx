'use client'

import type { SanitizedFieldPermissions } from 'payload'

import {
  fieldIsHiddenOrDisabled,
  getFieldPaths,
  getFieldPermissions,
  isFieldDisabled,
} from 'payload/shared'
import React from 'react'

import type { RenderFieldsProps } from './types.js'

import { RenderIfInViewport } from '../../elements/RenderIfInViewport/index.js'
import { useOperation } from '../../providers/Operation/index.js'
import { useForm } from '../Form/context.js'
import { FieldPathContext } from './context.js'
import { RenderField } from './RenderField.js'
import './index.css'

const baseClass = 'render-fields'

export { RenderFieldsProps as Props }

export const RenderFields: React.FC<RenderFieldsProps> = (props) => {
  const {
    className,
    fields,
    forceRender,
    parentIndexPath,
    parentPath,
    parentSchemaPath,
    permissions,
    readOnly: readOnlyFromParent,
  } = props

  const operation = useOperation()
  const { select } = useForm()

  if (fields && fields.length > 0) {
    return (
      <RenderIfInViewport
        className={[baseClass, className].filter(Boolean).join(' ')}
        forceRender={forceRender}
      >
        {fields.map((field, i) => {
          // For sidebar fields in the main fields array, `field` will be `null`, and visa versa
          // This is to keep the order of the fields consistent and maintain the correct index paths for the main fields (i)
          if (
            !field ||
            fieldIsHiddenOrDisabled(field) ||
            isFieldDisabled(field, select ? 'bulkEdit' : 'field')
          ) {
            return null
          }

          const {
            operation: hasOperationPermission,
            permissions: fieldPermissions,
            read: hasReadPermission,
          } = getFieldPermissions({
            field,
            operation,
            parentName: parentPath?.includes('.')
              ? parentPath.split('.')[parentPath.split('.').length - 1]
              : parentPath,
            permissions,
          })

          // If the user cannot read the field, then filter it out
          // This is different from `admin.readOnly` which is executed based on `operation`
          if ('name' in field && !hasReadPermission) {
            return null
          }

          // `admin.readOnly` displays the value but prevents the field from being edited
          let isReadOnly = readOnlyFromParent || field?.admin?.readOnly

          // If parent field is `readOnly: true`, but this field is `readOnly: false`, the field should still be editable
          if (isReadOnly && field.admin?.readOnly === false) {
            isReadOnly = false
          }

          // If the user does not have access at the operation level, to begin with, force it to be read-only
          if ('name' in field && !hasOperationPermission) {
            isReadOnly = true
          }

          const { indexPath, path, schemaPath } = getFieldPaths({
            field,
            index: i,
            parentIndexPath,
            parentPath,
            parentSchemaPath,
          })

          return (
            <FieldPathContext key={`${path}-${i}`} value={path}>
              <RenderField
                clientFieldConfig={field}
                forceRender={forceRender}
                indexPath={indexPath}
                parentPath={parentPath}
                parentSchemaPath={parentSchemaPath}
                path={path}
                permissions={fieldPermissions as SanitizedFieldPermissions}
                readOnly={isReadOnly}
                schemaPath={schemaPath}
              />
            </FieldPathContext>
          )
        })}
      </RenderIfInViewport>
    )
  }

  return null
}
