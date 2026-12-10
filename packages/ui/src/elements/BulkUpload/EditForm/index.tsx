'use client'

import React, { useCallback, useEffect, useMemo, useRef } from 'react'

import type { EditFormProps } from './types.js'

import { useFormInitializing } from '../../../forms/Form/context.js'
import { Form, useForm, useFormProcessing } from '../../../forms/Form/index.js'
import { WatchChildErrors } from '../../../forms/WatchChildErrors/index.js'
import { useConfig } from '../../../providers/Config/index.js'
import { useDocumentEvents } from '../../../providers/DocumentEvents/index.js'
import { useDocumentInfo } from '../../../providers/DocumentInfo/index.js'
import { OperationProvider } from '../../../providers/Operation/index.js'
import { useDocumentDrawerContext } from '../../DocumentDrawer/Provider.js'
import { DocumentFields } from '../../DocumentFields/index.js'
import { FileManager } from '../../FileManager/index.js'
import { useFormsManager } from '../FormsManager/index.js'
import './index.css'

const baseClass = 'collection-edit'

// This component receives props only on _pages_
// When rendered within a drawer, props are empty
// This is solely to support custom edit views which get server-rendered

export function EditForm({
  resetUploadEdits,
  submitted,
  updateUploadEdits,
  uploadEdits,
}: EditFormProps) {
  const {
    action,
    collectionSlug: docSlug,
    docPermissions,
    hasSavePermission,
    initialState,
    isInitializing,
    Upload: CustomUpload,
  } = useDocumentInfo()

  const { drawerSlug, onSave: onSaveFromContext } = useDocumentDrawerContext()
  // A bulk save sends the state each file had when it started, so edits meanwhile would be lost.
  const { isUploading } = useFormsManager()

  const { getEntityConfig } = useConfig()

  const collectionConfig = getEntityConfig({ collectionSlug: docSlug })
  const { reportUpdate } = useDocumentEvents()

  const collectionSlug = collectionConfig.slug

  const [schemaPath] = React.useState(collectionSlug)

  const onSave = useCallback(
    (json) => {
      reportUpdate({
        doc: json?.doc || json?.result,
        drawerSlug,
        entitySlug: collectionSlug,
        operation: 'create',
        updatedAt: json?.result?.updatedAt || new Date().toISOString(),
      })

      if (typeof onSaveFromContext === 'function') {
        void onSaveFromContext({
          ...json,
          operation: 'create',
        })
      }
      resetUploadEdits()
    },
    [collectionSlug, onSaveFromContext, reportUpdate, resetUploadEdits, drawerSlug],
  )

  return (
    <OperationProvider operation="create">
      <Form
        action={action}
        className={`${baseClass}__form`}
        disabled={isInitializing || !hasSavePermission}
        initialState={isInitializing ? undefined : initialState}
        isInitializing={isInitializing}
        method="POST"
        onSuccess={onSave}
        schemaPath={schemaPath}
        submitted={submitted}
      >
        <div className={`${baseClass}__upload-layout`}>
          {CustomUpload || (
            <FileManager
              collectionSlug={collectionConfig.slug}
              initialState={initialState}
              isUploadStartedOnSelect={false}
              readOnly={isUploading}
              resetUploadEdits={resetUploadEdits}
              updateUploadEdits={updateUploadEdits}
              uploadConfig={collectionConfig.upload}
              uploadEdits={uploadEdits}
            />
          )}
          <DocumentFields
            docPermissions={docPermissions}
            fields={collectionConfig.fields}
            forceSidebarWrap
            readOnly={isUploading}
            schemaPathSegments={[collectionConfig.slug]}
          />
        </div>
        <ReportAllErrors />
        <GetFieldProxy />
        <LockWhileBatchSaves />
      </Form>
    </OperationProvider>
  )
}

/**
 * Marks this file's form as processing while the bulk save runs, so every field, the file and a
 * custom `Upload` component lock the way they do during a save, which field config cannot undo.
 * A form that mounts during the batch resets its processing state once it initializes, after
 * this component's effects, so the lock is applied once initialization ends and again whenever
 * the form drops it while the batch still runs.
 *
 * Only the lock this component set is released when the batch ends. A save of this one form,
 * e.g. from Enter in its filename field, sets processing on its own and keeps it until it ends.
 */
function LockWhileBatchSaves() {
  const { isUploading } = useFormsManager()
  const { setProcessing } = useForm()
  const isInitializing = useFormInitializing()
  const isProcessing = useFormProcessing()
  const isLockedByBatchRef = useRef(false)

  useEffect(() => {
    if (isInitializing) {
      return
    }

    if (isUploading) {
      isLockedByBatchRef.current = true

      if (!isProcessing) {
        setProcessing(true)
      }
    } else if (isLockedByBatchRef.current) {
      isLockedByBatchRef.current = false

      if (isProcessing) {
        setProcessing(false)
      }
    }
  }, [isInitializing, isProcessing, isUploading, setProcessing])

  return null
}

function GetFieldProxy() {
  const { getField, getFields } = useForm()
  const { getFormDataRef } = useFormsManager()

  useEffect(() => {
    getFormDataRef.current = getFields
  }, [getFields, getField, getFormDataRef])

  return null
}

function ReportAllErrors() {
  const { docConfig } = useDocumentInfo()
  const { activeIndex, forms, setFormTotalErrorCount } = useFormsManager()
  const errorCountRef = React.useRef(0)

  const fileIsValid = useMemo(() => {
    const currentForm = forms[activeIndex]
    return currentForm?.formState?.file?.valid ?? true
  }, [activeIndex, forms])

  const reportFormErrorCount = React.useCallback(
    (fieldErrorCount: number) => {
      let newErrorCount = fieldErrorCount
      // If the file is invalid, count that as an error
      if (!fileIsValid) {
        newErrorCount += 1
      }
      if (newErrorCount === errorCountRef.current) {
        return
      }
      setFormTotalErrorCount({ errorCount: newErrorCount, index: activeIndex })
      errorCountRef.current = newErrorCount
    },
    [activeIndex, setFormTotalErrorCount, fileIsValid],
  )

  if (!docConfig) {
    return null
  }

  return (
    <WatchChildErrors fields={docConfig.fields} path={[]} setErrorCount={reportFormErrorCount} />
  )
}
