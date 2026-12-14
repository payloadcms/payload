'use client'

import type { ContextType } from 'react'

import { useModal } from '@faceless-ui/modal'
import { getDataFromFormState } from 'payload/shared'
import React from 'react'

import { FieldRendererContext } from '../../../forms/RenderFields/context.js'
import { PlusIcon } from '../../../icons/Plus/index.js'
import { useAuth } from '../../../providers/Auth/index.js'
import { useConfig } from '../../../providers/Config/index.js'
import { DocumentInfoProvider } from '../../../providers/DocumentInfo/index.js'
import { useTranslation } from '../../../providers/Translation/index.js'
import { Button } from '../../Button/index.js'
import { DialogHeader } from '../../Dialog/DialogHeader/index.js'
import { DialogModal } from '../../Dialog/DialogModal/index.js'
import { DialogTitle } from '../../Dialog/DialogTitle/index.js'
import { Dropzone } from '../../Dropzone/index.js'
import { ErrorPill } from '../../ErrorPill/index.js'
import { HierarchyFieldClient } from '../../Hierarchy/Field/index.client.js'
import { LoadingOverlay } from '../../Loading/index.js'
import { ActionsBar } from '../ActionsBar/index.js'
import { AddFilesView } from '../AddFilesView/index.js'
import { discardBulkUploadModalSlug, DiscardWithoutSaving } from '../DiscardWithoutSaving/index.js'
import { EditForm } from '../EditForm/index.js'
import { EditManyBulkUploads } from '../EditMany/index.js'
import { FileSidebar } from '../FileSidebar/index.js'
import { useFormsManager } from '../FormsManager/index.js'
import { useBulkUpload } from '../index.js'
import './index.css'

const baseClass = 'bulk-upload--file-manager'

const addMoreFilesModalSlug = 'bulk-upload-modal--add-more-files'

type Props = {
  readonly modalSlug: string
}

export function AddingFilesView({ modalSlug }: Props) {
  const {
    activeIndex,
    addFiles,
    collectionSlug,
    docPermissions,
    documentSlots,
    forms,
    hasPublishPermission,
    hasSavePermission,
    hasSubmitted,
    isInitializing,
    isUploading,
    resetUploadEdits,
    totalErrorCount,
    updateUploadEdits,
  } = useFormsManager()
  const { initialFiles, initialForms, maxFiles } = useBulkUpload()
  const activeForm = forms[activeIndex]
  const { getEntityConfig } = useConfig()
  const { i18n, t } = useTranslation()
  const { user } = useAuth()
  const { closeModal, openModal } = useModal()

  const handleAddFiles = React.useCallback(
    (filelist: FileList) => {
      void addFiles(filelist).then((didAddFiles) => {
        if (didAddFiles) {
          closeModal(addMoreFilesModalSlug)
        }
      })
    },
    [addFiles, closeModal],
  )

  const totalFileCount = isInitializing
    ? (initialFiles?.length ?? initialForms?.length)
    : forms.length
  const isBelowMaxFiles = typeof maxFiles === 'number' ? totalFileCount < maxFiles : true
  const canAddFiles = isBelowMaxFiles && !isInitializing

  const collectionConfig = getEntityConfig({ collectionSlug })

  const { HierarchyPickerIcons } = documentSlots
  const renderHierarchyField = React.useCallback<ContextType<typeof FieldRendererContext>>(
    ({ field, path, permissions, readOnly }) => {
      if (field.type !== 'relationship' || typeof field.relationTo !== 'string') {
        return
      }

      const hierarchy = getEntityConfig({ collectionSlug: field.relationTo })?.hierarchy
      const relatedCollection = hierarchy ? hierarchy.relatedCollections[collectionSlug] : undefined

      if (!relatedCollection?.usesHeaderPicker || relatedCollection.fieldName !== path) {
        return
      }

      const icons = HierarchyPickerIcons?.[field.relationTo]

      return (
        <HierarchyFieldClient
          field={field}
          Icon={icons?.FieldIcon}
          MoveDrawerIcon={icons?.MoveDrawerIcon}
          path={path}
          permissions={permissions}
          readOnly={readOnly}
        />
      )
    },
    [collectionSlug, getEntityConfig, HierarchyPickerIcons],
  )

  return (
    <FieldRendererContext value={renderHierarchyField}>
      <DialogModal className={baseClass} size="large" slug={modalSlug}>
        <Dropzone
          className={`${baseClass}__dropzone`}
          disabled={!canAddFiles}
          dropzoneStyle="outline"
          isPasteEnabled={false}
          multipleFiles
          onChange={handleAddFiles}
        >
          <DialogHeader
            onClose={() => openModal(discardBulkUploadModalSlug)}
            showClose={true}
            title={
              <div className={`${baseClass}__header-title-section`}>
                <DialogTitle title={t('upload:bulkUpload')} />
                {totalErrorCount > 0 && (
                  <ErrorPill count={totalErrorCount} i18n={i18n} withMessage />
                )}
              </div>
            }
          >
            {canAddFiles ? (
              <Button
                buttonStyle="secondary"
                icon={<PlusIcon size={24} />}
                iconPosition="left"
                onClick={() => openModal(addMoreFilesModalSlug)}
              >
                {t('upload:addFiles')}
              </Button>
            ) : null}

            <EditManyBulkUploads collection={collectionConfig} />
          </DialogHeader>

          <div className={`${baseClass}__body`}>
            <FileSidebar />

            <div className={`${baseClass}__editView`}>
              {activeForm && !isInitializing ? (
                <DocumentInfoProvider
                  collectionSlug={collectionSlug}
                  currentEditor={user}
                  docPermissions={docPermissions}
                  hasPublishedDoc={false}
                  hasPublishPermission={hasPublishPermission}
                  hasSavePermission={hasSavePermission}
                  id={null}
                  initialData={getDataFromFormState(activeForm.formState, true)}
                  initialState={activeForm.formState}
                  isLocked={false}
                  key={`${collectionSlug}-${activeIndex}-${forms.length}`}
                  lastUpdateTime={0}
                  mostRecentVersionIsAutosaved={false}
                  unpublishedVersionCount={0}
                  Upload={documentSlots.Upload}
                  versionCount={0}
                >
                  <EditForm
                    resetUploadEdits={resetUploadEdits}
                    submitted={hasSubmitted}
                    updateUploadEdits={updateUploadEdits}
                    uploadEdits={activeForm?.uploadEdits}
                  />
                </DocumentInfoProvider>
              ) : null}
            </div>
          </div>

          <ActionsBar />
        </Dropzone>

        {/* Inside the dialog, so the upload progress toast, which moves into it, stays on top. */}
        {isUploading && <LoadingOverlay animationDuration="250ms" overlayType="fullscreen" show />}

        {/* Nested Modals */}
        <AddFilesView
          acceptMimeTypes={collectionConfig?.upload?.mimeTypes?.join(', ')}
          modalSlug={addMoreFilesModalSlug}
          onDrop={handleAddFiles}
        />
        <DiscardWithoutSaving />
      </DialogModal>
    </FieldRendererContext>
  )
}
