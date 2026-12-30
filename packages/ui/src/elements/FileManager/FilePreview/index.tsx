'use client'
import { formatFilesize, isImage } from 'payload/shared'
import React from 'react'

import type { FileManagerProps } from '../index.js'

import { useTranslation } from '../../../providers/Translation/index.js'
import { appendCacheTag } from '../../../utilities/appendCacheTag.js'
import { MiniCarousel } from '../../MiniCarousel/index.js'
import { Thumbnail } from '../../Thumbnail/index.js'
import { getFilePreviewSrc } from '../../Upload/getFilePreviewSrc.js'
import { AudioPreview } from './AudioPreview/index.js'
import { PdfPreview } from './PdfPreview/index.js'
import { VideoPreview } from './VideoPreview/index.js'
import './index.css'

const baseClass = 'file-preview'

type Props = {
  readonly data: Record<string, unknown>
  /** A preview of unsaved edits to the main image. Image sizes are not previewed. */
  readonly editPreviewSrc?: null | string
  /** The image to preview. Defaults to `getFilePreviewSrc` when omitted. */
  readonly fileSrc?: null | string
  readonly imageCacheTag?: false | string
  readonly selectedSize?: null | string
  readonly selectedSizeData?: null | Record<string, unknown>
  readonly setSelectedSize: (size: null | string) => void
} & Pick<FileManagerProps, 'collectionSlug' | 'uploadConfig' | 'UploadFilePreview'>

export const FilePreview: React.FC<Props> = ({
  collectionSlug,
  data,
  editPreviewSrc,
  fileSrc,
  imageCacheTag,
  selectedSize,
  selectedSizeData,
  setSelectedSize,
  uploadConfig,
  UploadFilePreview,
}) => {
  const { t } = useTranslation()

  const hasVariants = uploadConfig?.variants?.length > 0
  const mimeType = (data?.mimeType as string) ?? ''
  const isImageFile = isImage(mimeType)
  const originalUrl = data?.url as string | undefined
  const isEditPreview = Boolean(editPreviewSrc) && !selectedSize
  const previewSrc = isEditPreview
    ? editPreviewSrc
    : (fileSrc ?? getFilePreviewSrc({ data, selectedSizeData }))

  const nativePreviewSrc = originalUrl ? appendCacheTag(originalUrl, imageCacheTag) : undefined

  // Video, audio and PDF files use built-in players. Everything else shows `fileSrc` as an image.
  const renderBuiltInPreview = () => {
    if (nativePreviewSrc && !isImageFile) {
      if (mimeType.startsWith('video/')) {
        return <VideoPreview fileSrc={nativePreviewSrc} />
      }
      if (mimeType.startsWith('audio/')) {
        return <AudioPreview fileSrc={nativePreviewSrc} />
      }
      if (mimeType === 'application/pdf') {
        return <PdfPreview fileSrc={nativePreviewSrc} title={data?.filename as string} />
      }
    }

    return (
      <Thumbnail
        className={`${baseClass}__thumbnail`}
        collectionSlug={collectionSlug}
        doc={selectedSizeData || data}
        fileSrc={previewSrc ?? undefined}
        imageCacheTag={imageCacheTag}
        size="expand"
        uploadConfig={uploadConfig}
      />
    )
  }

  const metaString = (() => {
    // The saved dimensions and file size do not describe the edited image.
    if (isEditPreview) {
      return t('version:preview')
    }
    // Describe only the selected size. A size can leave out values it does not record, such as the
    // file size of one built when it is requested, and the original's values would be wrong for it.
    const describedFile = selectedSizeData ?? data
    const w = describedFile?.width as number | undefined
    const h = describedFile?.height as number | undefined
    const filesize = describedFile?.filesize
    const parts: string[] = []
    if (typeof w === 'number' && typeof h === 'number') {
      parts.push(`${w} × ${h}`)
    }
    if (typeof filesize === 'number') {
      parts.push(formatFilesize(filesize))
    }
    if (describedFile?.mimeType) {
      parts.push(describedFile.mimeType as string)
    }
    return parts.join(' – ')
  })()

  return (
    <div className={baseClass}>
      {hasVariants && isImageFile && (
        <MiniCarousel
          doc={data}
          imageCacheTag={imageCacheTag}
          onSelect={setSelectedSize}
          selectedSize={selectedSize}
          uploadConfig={uploadConfig}
        />
      )}
      <div className={`${baseClass}__main`}>
        <div className={`${baseClass}__image-wrap`}>
          {UploadFilePreview ?? renderBuiltInPreview()}
        </div>
        <div className={`${baseClass}__info`}>
          <span className={`${baseClass}__info-label`}>
            {selectedSize ?? t('general:original')}
          </span>
          <span className={`${baseClass}__info-meta`}>{metaString}</span>
        </div>
      </div>
    </div>
  )
}
