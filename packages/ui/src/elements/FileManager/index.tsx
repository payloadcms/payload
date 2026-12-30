'use client'
import type { SanitizedCollectionConfig, UploadEdits } from 'payload'

import { useModal } from '@faceless-ui/modal'
import { formatFilesize, isImage } from 'payload/shared'
import React, { Fragment, useCallback, useEffect, useState } from 'react'
import { toast } from 'sonner'

import { FieldError } from '../../fields/FieldError/index.js'
import { fieldBaseClass } from '../../fields/shared/index.js'
import { TextInput } from '../../fields/Text/Input.js'
import { useForm } from '../../forms/Form/index.js'
import { useField } from '../../forms/useField/index.js'
import { useDocumentInfo } from '../../providers/DocumentInfo/index.js'
import { EditDepthProvider } from '../../providers/EditDepth/index.js'
import { useTranslation } from '../../providers/Translation/index.js'
import { useUploadControls } from '../../providers/UploadControls/index.js'
import { useUploadEdits } from '../../providers/UploadEdits/index.js'
import { useFileFieldUploadSession } from '../../providers/UploadSessions/useFileFieldUploadSession.js'
import { isFileTypeAccepted } from '../../utilities/isFileTypeAccepted.js'
import { Button } from '../Button/index.js'
import { Drawer } from '../Drawer/index.js'
import { Dropzone } from '../Dropzone/index.js'
import { EditUpload } from '../EditUpload/index.js'
import { PreviewSizes } from '../PreviewSizes/index.js'
import { Thumbnail } from '../Thumbnail/index.js'
import { getEditorFileSrc } from '../Upload/getEditorFileSrc.js'
import { getFileDownloadSrc, getFilePreviewSrc } from '../Upload/getFilePreviewSrc.js'
import { getInitialCrop } from '../Upload/getInitialCrop.js'
import { editDrawerSlug, sizePreviewSlug } from '../Upload/index.js'
import { UploadFromURLModal } from '../Upload/UploadFromURLModal/index.js'
import { usePasteFromClipboard } from '../Upload/usePasteFromClipboard.js'
import { useUploadFromUrl } from '../Upload/useUploadFromUrl.js'
import { useUploadPreview } from '../Upload/useUploadPreview.js'
import { UploadDropzoneContent } from '../UploadDropzoneContent/index.js'
import { AudioPreview } from './FilePreview/AudioPreview/index.js'
import { FilePreview } from './FilePreview/index.js'
import { PdfPreview } from './FilePreview/PdfPreview/index.js'
import { VideoPreview } from './FilePreview/VideoPreview/index.js'
import { FileToolbar } from './FileToolbar/index.js'
import './index.css'

const baseClass = 'file-manager'

export type FileManagerProps = {
  readonly collectionSlug: string
  readonly initialState?: import('payload').FormState
  /**
   * Whether large files start a resumable upload as soon as they are picked. Bulk upload turns
   * this off because it uploads its queue sequentially on save.
   * @default true
   */
  readonly isUploadStartedOnSelect?: boolean
  /**
   * When provided, upload edits are sourced from these props instead of the `useUploadEdits`
   * context. The bulk upload drawer uses this to drive per-file edits from its FormsManager.
   */
  readonly resetUploadEdits?: () => void
  readonly updateUploadEdits?: (args: UploadEdits) => void
  readonly uploadConfig: Omit<SanitizedCollectionConfig['upload'], 'uploadInstructions'>
  readonly UploadControls?: React.ReactNode
  readonly uploadEdits?: UploadEdits
  readonly UploadFilePreview?: React.ReactNode
  readonly UploadToolbarActions?: React.ReactNode
}

export const FileManager: React.FC<FileManagerProps> = ({
  collectionSlug,
  initialState,
  isUploadStartedOnSelect = true,
  resetUploadEdits: resetUploadEditsFromProps,
  updateUploadEdits: updateUploadEditsFromProps,
  uploadConfig,
  UploadControls,
  uploadEdits: uploadEditsFromProps,
  UploadFilePreview,
  UploadToolbarActions,
}) => {
  const { openModal } = useModal()
  const { t } = useTranslation()
  const { setModified } = useForm()
  const { id, data } = useDocumentInfo()
  const {
    hasPreviewError,
    isPreviewLoading,
    previewSrc: editPreviewSrc,
    requestPreview,
    resetPreview,
  } = useUploadPreview({ id, collectionSlug, updatedAt: data?.updatedAt })
  const validate = useCallback(
    (file: File | null | undefined) => {
      if (!file && file !== undefined) {
        return 'A file is required.'
      }
      if (file && (!file.name || file.name === '')) {
        return 'A file name is required.'
      }
      if (
        file instanceof File &&
        !isFileTypeAccepted({ file, mimeTypes: uploadConfig.mimeTypes })
      ) {
        return t('error:invalidFileType')
      }
      return true
    },
    [t, uploadConfig.mimeTypes],
  )
  const { errorMessage, setValue, showError, value } = useField<File>({
    path: 'file',
    validate,
  })
  const {
    setUploadControlFile,
    setUploadControlFileName,
    setUploadControlFileUrl,
    uploadControlFile,
    uploadControlFileUrl,
  } = useUploadControls()
  const uploadEditsContext = useUploadEdits()
  const resetUploadEdits = resetUploadEditsFromProps ?? uploadEditsContext.resetUploadEdits
  const updateUploadEdits = updateUploadEditsFromProps ?? uploadEditsContext.updateUploadEdits
  const uploadEdits = uploadEditsFromProps ?? uploadEditsContext.uploadEdits

  const [fileSrc, setFileSrc] = useState<null | string>(null)
  const [removedFile, setRemovedFile] = useState(false)
  const [filename, setFilename] = useState<string>(value?.name || '')
  const [selectedSize, setSelectedSize] = useState<null | string>(null)

  const acceptMimeTypes = uploadConfig.mimeTypes?.join(', ')
  const imageCacheTag = uploadConfig?.cacheTags && data?.updatedAt

  const hasVariants = uploadConfig?.variants?.length > 0
  const hasImageAdjustments = Boolean(uploadConfig?.hasImageAdjustments)
  const focalPointEnabled = uploadConfig?.focalPoint === true
  const { crop: showCrop = true, focalPoint = true } = uploadConfig
  const showFocalPoint = focalPoint && (hasVariants || hasImageAdjustments || focalPointEnabled)

  const selectedSizeData = selectedSize
    ? (data?.variants?.[selectedSize] as Record<string, unknown>)
    : null
  const previewSrc = getFilePreviewSrc({ data, selectedSizeData })
  const downloadSrc = getFileDownloadSrc({ data, selectedSizeData })
  const sidePanelMimeType = data?.mimeType as string | undefined
  const fileTypeIsAdjustable =
    !!sidePanelMimeType &&
    isImage(sidePanelMimeType) &&
    sidePanelMimeType !== 'image/svg+xml' &&
    sidePanelMimeType !== 'image/jxl'

  const { hasUploadSession, onFileChange: onSessionFileChange } = useFileFieldUploadSession({
    collectionSlug,
    hasStoredFile: Boolean(data?.filename),
    isEnabled: isUploadStartedOnSelect,
    setFilename,
    setRemovedFile,
    setValue,
  })

  const renameFile = (fileToChange: File, newName: string): File =>
    new File([fileToChange], newName, {
      type: fileToChange.type,
      lastModified: fileToChange.lastModified,
    })

  const handleFileChange = useCallback(
    ({ file, isNewFile = true }: { file: File | null; isNewFile?: boolean }) => {
      if (
        file instanceof File &&
        !isFileTypeAccepted({ file, mimeTypes: uploadConfig.mimeTypes })
      ) {
        toast.error(t('error:invalidFileType'))
        return
      }
      if (isNewFile) {
        resetPreview()
        setFilename(file?.name ?? '')
        if (file instanceof File) {
          setFileSrc(URL.createObjectURL(file))
        }
      }
      onSessionFileChange({ file })
      setValue(file)
      setUploadControlFileUrl('')
      setUploadControlFileName(null)
      setUploadControlFile(null)
    },
    [
      onSessionFileChange,
      resetPreview,
      setValue,
      setUploadControlFile,
      setUploadControlFileName,
      setUploadControlFileUrl,
      t,
      uploadConfig.mimeTypes,
    ],
  )

  const handleFileNameChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const updatedFileName = e.target.value
      if (value) {
        handleFileChange({ file: renameFile(value, updatedFileName), isNewFile: false })
        setFilename(updatedFileName)
      }
    },
    [handleFileChange, value],
  )

  const handleFileSelection = useCallback(
    (files: FileList) => handleFileChange({ file: files?.[0] }),
    [handleFileChange],
  )

  const handleFileFetchedFromUrl = useCallback(
    (file: File) => handleFileChange({ file }),
    [handleFileChange],
  )

  const { fileUrl, handleUrlSubmit, isValidUrl, setFileUrl } = useUploadFromUrl({
    collectionSlug,
    onFileFetched: handleFileFetchedFromUrl,
    uploadConfig,
  })

  const handlePasteFromClipboard = usePasteFromClipboard({
    handleFileSelection,
    handleUrlSubmit,
    setFileUrl,
    uploadConfig,
  })

  const handleFileRemoval = useCallback(() => {
    setRemovedFile(true)
    handleFileChange({ file: null })
    setFileSrc('')
    setFileUrl('')
    setSelectedSize(null)
    resetUploadEdits()
    setUploadControlFileUrl('')
    setUploadControlFileName(null)
    setUploadControlFile(null)
  }, [
    handleFileChange,
    resetUploadEdits,
    setFileUrl,
    setUploadControlFile,
    setUploadControlFileName,
    setUploadControlFileUrl,
  ])

  const onEditsSave = useCallback(
    (args: UploadEdits) => {
      setModified(true)
      updateUploadEdits(args)
      setSelectedSize(null)
      // `updateUploadEdits` merges, so preview the merged edits that Save will send.
      void requestPreview({ file: value ?? undefined, uploadEdits: { ...uploadEdits, ...args } })
    },
    [requestPreview, setModified, updateUploadEdits, uploadEdits, value],
  )

  // Reset states for when replacing the file with a new upload
  useEffect(() => {
    setSelectedSize(null)
    setRemovedFile(false)
    setFileSrc('')
  }, [data?.url, data?.filename])

  useEffect(() => {
    if (initialState?.file?.value instanceof File) {
      setFileSrc(URL.createObjectURL(initialState.file.value))
      setRemovedFile(false)
    }
  }, [initialState])

  useEffect(() => {
    return () => {
      if (fileSrc?.startsWith('blob:')) {
        URL.revokeObjectURL(fileSrc)
      }
    }
  }, [fileSrc])

  useEffect(() => {
    const handleControlFileUrl = async () => {
      if (uploadControlFileUrl) {
        setFileUrl(uploadControlFileUrl)
        await handleUrlSubmit()
      }
    }
    void handleControlFileUrl()
  }, [uploadControlFileUrl, handleUrlSubmit, setFileUrl])

  useEffect(() => {
    if (uploadControlFile) {
      handleFileChange({ file: uploadControlFile })
    }
  }, [uploadControlFile, handleFileChange])

  // Preview a freshly-selected (not-yet-saved) file from its local object URL, so video/audio/PDF
  // are playable/viewable just like images. Sizing is capped in CSS so large files stay contained.
  const renderSelectedFilePreview = (src: string) => {
    const fileType = value?.type ?? ''

    if (fileType.startsWith('video/')) {
      return (
        <div className={`${baseClass}__selected-preview`}>
          <VideoPreview fileSrc={src} />
        </div>
      )
    }

    if (fileType.startsWith('audio/')) {
      return (
        <div className={`${baseClass}__selected-preview ${baseClass}__selected-preview--audio`}>
          <AudioPreview fileSrc={src} />
        </div>
      )
    }

    if (fileType === 'application/pdf') {
      return (
        <div className={`${baseClass}__selected-preview`}>
          <PdfPreview fileSrc={src} title={value?.name} />
        </div>
      )
    }

    return (
      <div className={`${baseClass}__selected-preview`}>
        <Thumbnail
          collectionSlug={collectionSlug}
          doc={{ filename: filename || value?.name }}
          fileSrc={isImage(fileType) ? src : null}
          size="expand"
        />
      </div>
    )
  }

  const drawers = (
    <Fragment>
      {(value || data?.filename) && (
        <EditDepthProvider>
          <EditUpload
            fileName={value?.name || (data?.filename as string)}
            fileSrc={getEditorFileSrc({ data, fileSrc, hasSelectedFile: Boolean(value) })}
            imageCacheTag={imageCacheTag}
            initialCrop={getInitialCrop({ data, hasSelectedFile: Boolean(value), uploadEdits })}
            initialFocalPoint={{
              x: uploadEdits?.focalPoint?.x || (data?.focalX as number) || 50,
              y: uploadEdits?.focalPoint?.y || (data?.focalY as number) || 50,
            }}
            // The editor keeps its crop in state, so it starts again for each new file.
            key={value ? `${value.name}-${value.lastModified}` : (data?.filename as string)}
            onSave={onEditsSave}
            showCrop={showCrop}
            showFocalPoint={showFocalPoint}
          />
        </EditDepthProvider>
      )}
      {data && hasVariants && (
        <Drawer
          className={`${baseClass}__preview-drawer`}
          hoverTitle
          slug={sizePreviewSlug}
          title={t('upload:sizesFor', { label: data.filename })}
        >
          <PreviewSizes doc={data} imageCacheTag={imageCacheTag} uploadConfig={uploadConfig} />
        </Drawer>
      )}
      {uploadConfig?.pasteURL !== false && (
        <UploadFromURLModal
          fileUrl={fileUrl}
          handleUrlSubmit={handleUrlSubmit}
          isValidUrl={isValidUrl}
          setFileUrl={setFileUrl}
        />
      )}
    </Fragment>
  )

  // Hide the create file input when the collection opts out of it (unless the user has explicitly
  // removed an existing file or already selected a new one).
  const showUploadInput = Boolean(value) || removedFile || !uploadConfig?.hideFileInputOnCreate

  return (
    <div
      aria-busy={isPreviewLoading}
      className={[fieldBaseClass, baseClass].filter(Boolean).join(' ')}
    >
      <FieldError message={errorMessage} path="filename" showError={showError} />
      <div className={`${baseClass}__panel`}>
        {data?.filename && !removedFile && (
          <FileToolbar
            actions={UploadToolbarActions}
            filename={data.filename as string}
            fileSrc={downloadSrc}
            fileUrl={data?.url as string}
            hideRemoveFile={uploadConfig?.hideRemoveFile}
            isAdjustable={fileTypeIsAdjustable}
            onEditImage={() => openModal(editDrawerSlug)}
            onReplace={handleFileRemoval}
          />
        )}
        <div className={`${baseClass}__content`}>
          {data?.filename && !removedFile ? (
            <FilePreview
              collectionSlug={collectionSlug}
              data={data}
              editPreviewSrc={editPreviewSrc}
              fileSrc={previewSrc}
              imageCacheTag={imageCacheTag}
              selectedSize={selectedSize}
              selectedSizeData={selectedSizeData}
              setSelectedSize={setSelectedSize}
              uploadConfig={uploadConfig}
              UploadFilePreview={UploadFilePreview}
            />
          ) : showUploadInput ? (
            <div className={`${baseClass}__upload`}>
              {!value && removedFile && data?.filename && (
                <Button
                  aria-label={t('general:cancel')}
                  buttonStyle="secondary"
                  className={`${baseClass}__remove`}
                  icon="x"
                  onClick={() => setRemovedFile(false)}
                  round
                  tooltip={t('general:cancel')}
                />
              )}
              {!value && (
                <Dropzone onChange={handleFileSelection}>
                  <UploadDropzoneContent
                    acceptMimeTypes={acceptMimeTypes}
                    extraControls={UploadControls}
                    onFilesSelected={handleFileSelection}
                    onPasteFromClipboard={handlePasteFromClipboard}
                    pasteButtonClassName={`${baseClass}__pasteFromClipboard`}
                    pasteTooltip={t('upload:pasteURL')}
                  />
                </Dropzone>
              )}
              {value && (
                <Fragment>
                  <Button
                    aria-label={t('general:cancel')}
                    buttonStyle="secondary"
                    className={`${baseClass}__remove`}
                    icon="x"
                    onClick={handleFileRemoval}
                    round
                    tooltip={t('general:cancel')}
                  />
                  {/* An adopted upload's bytes are in storage, so it has nothing to preview. */}
                  {fileSrc && renderSelectedFilePreview(editPreviewSrc || fileSrc)}
                  <div className={`${baseClass}__file-adjustments`}>
                    {/* Custom id so this editor doesn't collide with the hidden auto `filename` field. */}
                    <TextInput
                      id="field-filemanager-filename"
                      label={t('upload:fileName')}
                      onChange={handleFileNameChange}
                      path="filename"
                      readOnly={hasUploadSession}
                      value={filename || value.name}
                    />
                    {(value.size || value.type) && (
                      <span className={`${baseClass}__selected-meta`}>
                        {[value.size ? formatFilesize(value.size) : null, value.type]
                          .filter(Boolean)
                          .join(' – ')}
                      </span>
                    )}
                  </div>
                </Fragment>
              )}
            </div>
          ) : null}
        </div>
      </div>
      <div role="status">
        {isPreviewLoading ? t('general:loading') : editPreviewSrc ? t('version:preview') : null}
      </div>
      {hasPreviewError && <div role="alert">{t('error:previewing')}</div>}
      {drawers}
    </div>
  )
}
