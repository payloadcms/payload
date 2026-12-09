'use client'
import React, { useRef } from 'react'

import { useElementHeightVariable } from '../../../hooks/useElementHeightVariable.js'
import { ChevronIcon } from '../../../icons/Chevron/index.js'
import { CropIcon } from '../../../icons/Crop/index.js'
import { DownloadIcon } from '../../../icons/Download/index.js'
import { LinkIcon } from '../../../icons/Link/index.js'
import { NewTabIcon } from '../../../icons/NewTab/index.js'
import { SwapIcon } from '../../../icons/Swap/index.js'
import { useTranslation } from '../../../providers/Translation/index.js'
import { Button } from '../../Button/index.js'
import { CopyToClipboard } from '../../CopyToClipboard/index.js'
import { Popup } from '../../Popup/index.js'
import * as PopupList from '../../Popup/PopupButtonList/index.js'
import './index.css'

const baseClass = 'file-toolbar'

type Props = {
  /** Custom actions rendered after the built-in actions. */
  readonly actions?: React.ReactNode
  readonly filename: string
  readonly fileSrc?: null | string
  readonly fileUrl?: null | string
  readonly hideRemoveFile?: boolean
  readonly isAdjustable?: boolean
  readonly onEditImage?: () => void
  readonly onReplace?: () => void
}

export const FileToolbar: React.FC<Props> = ({
  actions,
  filename,
  fileSrc,
  fileUrl,
  hideRemoveFile,
  isAdjustable,
  onEditImage,
  onReplace,
}) => {
  const { t } = useTranslation()
  const ref = useRef<HTMLDivElement>(null)
  useElementHeightVariable({ cssVar: '--file-toolbar-height', ref })

  return (
    <div className={baseClass} ref={ref}>
      <div className={`${baseClass}__left`}>
        {hideRemoveFile ? (
          <span className={`${baseClass}__filename-btn ${baseClass}__filename-btn--static`}>
            <span className={`${baseClass}__filename-text`}>{filename}</span>
          </span>
        ) : (
          <Popup
            button={
              <button className={`${baseClass}__filename-btn`} type="button">
                <span className={`${baseClass}__filename-text`}>{filename}</span>
                <ChevronIcon size={16} />
              </button>
            }
            buttonType="custom"
            horizontalAlign="left"
            popupType="menu"
            portalClassName={`${baseClass}__filename-popup`}
            size="fit-content"
            verticalAlign="bottom"
          >
            <PopupList.MenuItem>
              <PopupList.Button icon={<SwapIcon />} onClick={onReplace}>
                {t('upload:replaceFile')}
              </PopupList.Button>
            </PopupList.MenuItem>
          </Popup>
        )}
      </div>

      <div className={`${baseClass}__right`}>
        {fileUrl && (
          <CopyToClipboard
            defaultMessage={t('upload:copyLinkToFile')}
            icon={<LinkIcon />}
            value={fileUrl}
          />
        )}
        {isAdjustable && (
          <Button
            aria-label={t('upload:editImage')}
            buttonStyle="ghost"
            icon={<CropIcon size={24} />}
            margin={false}
            onClick={onEditImage}
            round={false}
            tooltip={t('upload:editImage')}
          />
        )}
        {fileSrc && (
          <a
            aria-label={t('fields:openInNewTab')}
            className={`${baseClass}__icon-link`}
            href={fileSrc}
            rel="noopener noreferrer"
            target="_blank"
            title={t('fields:openInNewTab')}
          >
            <NewTabIcon size={24} />
          </a>
        )}
        {fileSrc && (
          <a
            aria-label={t('upload:download')}
            className={`${baseClass}__icon-link`}
            download={filename}
            href={fileSrc}
            title={t('upload:download')}
          >
            <DownloadIcon size={24} />
          </a>
        )}
        {actions ? <div className={`${baseClass}__actions`}>{actions}</div> : null}
      </div>
    </div>
  )
}
