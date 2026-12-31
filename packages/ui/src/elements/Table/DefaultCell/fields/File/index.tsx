'use client'
import type {
  ClientCollectionConfig,
  DefaultCellComponentProps,
  TextFieldClient,
  UploadFieldClient,
} from 'payload'

import { getBestFitFromSizes, isImage } from 'payload/shared'
import React from 'react'

import './index.css'
import { Thumbnail } from '../../../../Thumbnail/index.js'

const baseClass = 'file'

export interface FileCellProps extends DefaultCellComponentProps<
  TextFieldClient | UploadFieldClient
> {
  readonly collectionConfig: ClientCollectionConfig
  readonly Placeholder?: React.ReactNode
}

export const FileCell: React.FC<FileCellProps> = ({
  cellData: filename,
  collectionConfig,
  field,
  Placeholder,
  rowData,
}) => {
  const filenameText = String(filename)
  const fieldPreviewAllowed = 'displayPreview' in field ? field.displayPreview : undefined
  const previewAllowed = fieldPreviewAllowed ?? collectionConfig.upload?.displayPreview ?? true

  if (previewAllowed) {
    const isFileImage = isImage(rowData?.mimeType)
    let fileSrc: string | undefined = isFileImage
      ? rowData?.thumbnailURL || rowData?.url
      : rowData?.thumbnailURL

    if (isFileImage) {
      fileSrc = getBestFitFromSizes({
        sizes: rowData?.variants,
        thumbnailURL: rowData?.thumbnailURL,
        url: rowData?.url,
        width: rowData?.width,
      })
    }

    const uploadConfig = collectionConfig?.upload
    const imageCacheTag = uploadConfig?.cacheTags && rowData?.updatedAt

    return (
      <div className={baseClass}>
        <Thumbnail
          className={`${baseClass}__thumbnail`}
          collectionSlug={collectionConfig?.slug}
          doc={{
            ...rowData,
            filename,
          }}
          fileSrc={fileSrc}
          imageCacheTag={imageCacheTag}
          Placeholder={Placeholder}
          size="small"
          uploadConfig={uploadConfig}
        />
        <span className={`${baseClass}__filename`}>{filenameText}</span>
      </div>
    )
  }

  if (Placeholder) {
    return (
      <div className={baseClass}>
        <span aria-hidden="true">{Placeholder}</span>
        <span className={`${baseClass}__filename`}>{filenameText}</span>
      </div>
    )
  }

  return <>{filenameText}</>
}
