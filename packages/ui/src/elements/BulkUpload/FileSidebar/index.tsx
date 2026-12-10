'use client'

import { isImage } from 'payload/shared'
import React from 'react'

import { SelectInput } from '../../../fields/Select/Input.js'
import { CheckIcon } from '../../../icons/Check/index.js'
import { ClockIcon } from '../../../icons/Clock/index.js'
import { XIcon } from '../../../icons/X/index.js'
import { useTranslation } from '../../../providers/Translation/index.js'
import { getUploadPercent } from '../../../providers/UploadSessions/browser.js'
import { ErrorPill } from '../../ErrorPill/index.js'
import { Progress } from '../../Progress/index.js'
import { ShimmerEffect } from '../../ShimmerEffect/index.js'
import { createThumbnail } from '../../Thumbnail/createThumbnail.js'
import { Thumbnail } from '../../Thumbnail/index.js'
import './index.css'
import { useFormsManager } from '../FormsManager/index.js'
import { useBulkUpload } from '../index.js'
import { useUploadCollectionOptions } from '../useUploadCollectionOptions.js'

const baseClass = 'file-selections'

export function FileSidebar() {
  const {
    activeIndex,
    changeCollectionSlug,
    fileStatuses,
    forms,
    isInitializing,
    isUploading,
    removeFile,
    setActiveIndex,
  } = useFormsManager()
  const { initialFiles, initialForms, uploadProgress } = useBulkUpload()
  const { i18n, t } = useTranslation()

  /**
   * The state of a file in the bulk save that is running, as text in its row, so it does not
   * rely on color and reads as part of the row's name. The batch toast announces each file.
   * `percent` is left out while an uploading file's progress is unknown.
   */
  const getFileStatus = (
    formID: string,
  ):
    | {
        kind: 'failed' | 'saved' | 'uploading' | 'waiting'
        label: string
        percent?: number
        short?: string
      }
    | undefined => {
    if (!isUploading) {
      return undefined
    }

    const status = fileStatuses[formID]
    const current = uploadProgress?.current

    if (status === 'waiting' && current?.formID === formID && current.status === 'uploading') {
      // No percentage until the first bytes are reported; some upload handlers never report any.
      if (current.totalBytes > 0 && current.loadedBytes === 0) {
        return { kind: 'uploading', label: t('general:uploading') }
      }

      if (current.totalBytes > 0 && current.loadedBytes < current.totalBytes) {
        const percent = getUploadPercent({ progress: current })

        return {
          kind: 'uploading',
          label: t('upload:bulkFileUploading', { percent }),
          percent,
          short: `${percent}%`,
        }
      }

      return { kind: 'uploading', label: t('upload:bulkFileProcessing') }
    }

    if (status === 'saved') {
      return { kind: 'saved', label: t('upload:bulkFileSaved') }
    }

    if (status === 'failed') {
      return { kind: 'failed', label: t('upload:bulkFileNotSaved') }
    }

    return status === 'waiting'
      ? { kind: 'waiting', label: t('upload:bulkFileWaiting') }
      : undefined
  }

  const rowButtonsRef = React.useRef<Array<HTMLButtonElement | null>>([])

  // Save is disabled while the batch runs. If it had focus, focus would fall out of the dialog, so
  // it moves to the active file's row, which shows how that file is doing.
  React.useEffect(() => {
    if (!isUploading) {
      return
    }

    const { activeElement } = document

    if (
      !activeElement ||
      activeElement === document.body ||
      (activeElement instanceof HTMLButtonElement && activeElement.disabled)
    ) {
      rowButtonsRef.current[activeIndex]?.focus({ preventScroll: true })
    }
  }, [activeIndex, isUploading])

  const handleRemoveFile = React.useCallback(
    (indexToRemove: number) => {
      removeFile(indexToRemove)
    },
    [removeFile],
  )

  const getFileSize = React.useCallback((file: File) => {
    const size = file.size
    const i = size === 0 ? 0 : Math.floor(Math.log(size) / Math.log(1024))
    const decimals = i > 1 ? 1 : 0
    const formattedSize =
      (size / Math.pow(1024, i)).toFixed(decimals) + ' ' + ['B', 'kB', 'MB', 'GB', 'TB'][i]
    return formattedSize
  }, [])

  const { collectionSlug: bulkUploadCollectionSlug } = useBulkUpload()

  const collectionOptions = useUploadCollectionOptions()

  return (
    <div className={baseClass}>
      {collectionOptions.length > 1 && (
        <div className={`${baseClass}__header`}>
          <SelectInput
            className={`${baseClass}__collectionSelect`}
            isClearable={false}
            Label={null}
            label={t('general:collection')}
            name="groupBy"
            onChange={(e) => {
              const val: string =
                typeof e === 'object' && 'value' in e
                  ? (e?.value as string)
                  : (e as unknown as string)
              changeCollectionSlug(val)
            }}
            options={collectionOptions}
            path="groupBy"
            readOnly={isInitializing || isUploading}
            required
            value={bulkUploadCollectionSlug}
          />
        </div>
      )}

      <div className={`${baseClass}__animateWrapper scrollbar-thin`}>
        <div className={`${baseClass}__filesContainer`}>
          {isInitializing &&
          forms.length === 0 &&
          (initialFiles?.length > 0 || initialForms?.length > 0)
            ? (initialFiles ? Array.from(initialFiles) : initialForms).map((file, index) => (
                <ShimmerEffect
                  animationDelay={`calc(${index} * ${60}ms)`}
                  height="35px"
                  key={index}
                />
              ))
            : null}
          {forms.map(({ errorCount, formID, formState }, index) => {
            const currentFile = (formState?.file?.value as File) || ({} as File)
            const fileStatus = getFileStatus(formID)

            return (
              <div
                className={[
                  `${baseClass}__fileRowContainer`,
                  index === activeIndex && `${baseClass}__fileRowContainer--active`,
                  fileStatus?.kind === 'waiting' && `${baseClass}__fileRowContainer--waiting`,
                  errorCount && errorCount > 0 && `${baseClass}__fileRowContainer--error`,
                ]
                  .filter(Boolean)
                  .join(' ')}
                key={formID}
              >
                <button
                  className={`${baseClass}__fileRow`}
                  disabled={isInitializing}
                  onClick={() => setActiveIndex(index)}
                  ref={(element) => {
                    rowButtonsRef.current[index] = element
                  }}
                  type="button"
                >
                  <SidebarThumbnail file={currentFile} formID={formID} />
                  {/* The compact layout shows only thumbnails; this badge stands in for the status
                      text, which stays in the row's name for screen readers. */}
                  {fileStatus ? (
                    <span
                      aria-hidden="true"
                      className={`${baseClass}__statusBadge ${baseClass}__statusBadge--${fileStatus.kind}`}
                    >
                      {fileStatus.kind === 'saved' ? (
                        <CheckIcon />
                      ) : fileStatus.kind === 'failed' ? (
                        <XIcon />
                      ) : fileStatus.kind === 'waiting' ? (
                        <ClockIcon />
                      ) : (
                        (fileStatus.short ?? '…')
                      )}
                    </span>
                  ) : null}
                  <div className={`${baseClass}__fileDetails`}>
                    <p className={`${baseClass}__fileName`} title={currentFile.name}>
                      {currentFile.name || t('upload:noFile')}
                    </p>
                    {fileStatus ? (
                      <p
                        className={`${baseClass}__fileStatus ${baseClass}__fileStatus--${fileStatus.kind}`}
                      >
                        {fileStatus.label}
                      </p>
                    ) : null}
                  </div>
                  {currentFile instanceof File ? (
                    <p className={`${baseClass}__fileSize`}>{getFileSize(currentFile)}</p>
                  ) : null}
                  <div className={`${baseClass}__remove ${baseClass}__remove--underlay`}>
                    <XIcon />
                  </div>

                  {errorCount ? (
                    <ErrorPill
                      className={`${baseClass}__errorCount`}
                      count={errorCount}
                      i18n={i18n}
                    />
                  ) : null}
                </button>

                <button
                  aria-label={`${t('general:remove')}: ${currentFile.name || t('upload:noFile')}`}
                  className={`${baseClass}__remove ${baseClass}__remove--overlay`}
                  disabled={isUploading}
                  onClick={() => handleRemoveFile(index)}
                  type="button"
                >
                  <XIcon />
                </button>
                {/* The uploading file's progress along the bottom of its row. Its status text, in
                    the row's name, says the same to screen readers. */}
                {fileStatus?.kind === 'uploading' ? (
                  <div aria-hidden="true" className={`${baseClass}__progress`}>
                    <Progress aria-label={fileStatus.label} value={fileStatus.percent} />
                  </div>
                ) : null}
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}

function SidebarThumbnail({ file, formID }: { file: File; formID: string }) {
  const [thumbnailURL, setThumbnailURL] = React.useState<null | string>(null)
  const [isLoading, setIsLoading] = React.useState(true)

  React.useEffect(() => {
    let isCancelled = false

    async function generateThumbnail() {
      setIsLoading(true)
      setThumbnailURL(null)

      try {
        if (isImage(file.type)) {
          const url = await createThumbnail(file)
          if (!isCancelled) {
            setThumbnailURL(url)
          }
        } else {
          setThumbnailURL(null)
        }
      } catch (_) {
        if (!isCancelled) {
          setThumbnailURL(null)
        }
      } finally {
        if (!isCancelled) {
          setIsLoading(false)
        }
      }
    }

    void generateThumbnail()

    return () => {
      isCancelled = true
    }
  }, [file])

  if (isLoading) {
    return <ShimmerEffect className={`${baseClass}__thumbnail-shimmer`} disableInlineStyles />
  }

  return (
    <Thumbnail
      // The row's button already names the file.
      alt=""
      className={`${baseClass}__thumbnail`}
      fileSrc={thumbnailURL}
      key={`${formID}-${thumbnailURL || 'placeholder'}`}
    />
  )
}
