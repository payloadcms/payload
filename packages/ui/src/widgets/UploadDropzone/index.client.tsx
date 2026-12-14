'use client'

import React from 'react'
import { toast } from 'sonner'

import { useBulkUpload } from '../../elements/BulkUpload/index.js'
import { Button } from '../../elements/Button/index.js'
import { Dropzone } from '../../elements/Dropzone/index.js'
import { useModal } from '../../elements/Modal/index.js'
import { ImageStackIcon } from '../../icons/ImageStack/index.js'
import { useRouter } from '../../providers/RouterAdapter/index.js'
import { useTranslation } from '../../providers/Translation/index.js'
import { isFileTypeAccepted } from '../../utilities/isFileTypeAccepted.js'

type Props = {
  collections: Array<{ mimeTypes?: string[]; slug: string }>
}

/**
 * @internal - may change or be removed without a major version bump
 */
export function UploadDropzoneWidgetClient({ collections }: Props) {
  const { modalSlug, setCollectionSlug, setInitialFiles, setOnSuccess, setSelectableCollections } =
    useBulkUpload()
  const { openModal } = useModal()
  const router = useRouter()
  const { t } = useTranslation()

  const openUpload = React.useCallback(
    ({
      collectionSlug = collections[0].slug,
      files,
    }: { collectionSlug?: string; files?: FileList } = {}) => {
      setSelectableCollections(collections.map(({ slug }) => slug))
      setCollectionSlug(collectionSlug)
      setInitialFiles(files)
      // Widgets render on the server, so a refresh shows the new files in every widget.
      setOnSuccess(() => router.refresh())
      openModal(modalSlug)
    },
    [
      collections,
      modalSlug,
      openModal,
      router,
      setCollectionSlug,
      setInitialFiles,
      setOnSuccess,
      setSelectableCollections,
    ],
  )

  const onDrop = React.useCallback(
    (files: FileList) => {
      const compatibleCollections = collections.filter(({ mimeTypes }) =>
        Array.from(files).every((file) => isFileTypeAccepted({ file, mimeTypes })),
      )

      if (!compatibleCollections.length) {
        toast.error(t('error:invalidFileType'))
        return
      }

      openUpload({ collectionSlug: compatibleCollections[0].slug, files })
    },
    [collections, openUpload, t],
  )

  return (
    <Dropzone
      className="upload-dropzone-widget__dropzone"
      dropzoneStyle="outline"
      multipleFiles
      onChange={onDrop}
    >
      <div className="upload-dropzone-widget__content">
        <span aria-hidden="true" className="upload-dropzone-widget__icon">
          <ImageStackIcon />
        </span>
        <p className="upload-dropzone-widget__description">
          {t('dashboard:widgetUploadDropzoneDescription')}
        </p>
        <Button buttonStyle="secondary" onClick={() => openUpload()} size="medium">
          {t('dashboard:widgetUploadFiles')}
        </Button>
      </div>
    </Dropzone>
  )
}
