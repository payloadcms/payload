'use client'

import React from 'react'

import { ChevronIcon } from '../../../icons/Chevron/index.js'
import { useConfig } from '../../../providers/Config/index.js'
import { useTranslation } from '../../../providers/Translation/index.js'
import { Button } from '../../Button/index.js'
import { DialogFooter } from '../../Dialog/DialogFooter/index.js'
import { useFormsManager } from '../FormsManager/index.js'
import './index.css'

const baseClass = 'bulk-upload--actions-bar'

export function ActionsBar() {
  const { activeIndex, forms, setActiveIndex } = useFormsManager()
  const { t } = useTranslation()

  return (
    <DialogFooter>
      {forms.length > 1 && (
        <div className={`${baseClass}__multipleFiles`}>
          <div className={`${baseClass}__navigation`}>
            <p className={`${baseClass}__locationText`}>
              <strong>{activeIndex + 1}</strong>
              {` ${t('general:of')} `}
              <strong>{forms.length}</strong>
            </p>

            <div className={`${baseClass}__controls`}>
              <Button
                aria-label={t('general:previous')}
                buttonStyle="secondary"
                icon={<ChevronIcon direction="left" />}
                onClick={() => {
                  const nextIndex = activeIndex - 1
                  if (nextIndex < 0) {
                    setActiveIndex(forms.length - 1)
                  } else {
                    setActiveIndex(nextIndex)
                  }
                }}
                type="button"
              />
              <Button
                aria-label={t('general:next')}
                buttonStyle="secondary"
                icon={<ChevronIcon direction="right" />}
                onClick={() => {
                  const nextIndex = activeIndex + 1
                  if (nextIndex === forms.length) {
                    setActiveIndex(0)
                  } else {
                    setActiveIndex(nextIndex)
                  }
                }}
                type="button"
              />
            </div>
          </div>
        </div>
      )}

      <Actions className={`${baseClass}__saveButtons`} />
    </DialogFooter>
  )
}

type ActionsProps = {
  readonly className?: string
}
export function Actions({ className }: ActionsProps) {
  const { getEntityConfig } = useConfig()
  const { t } = useTranslation()
  const {
    collectionSlug,
    hasPublishPermission,
    hasSavePermission,
    isInitializing,
    isUploading,
    saveAllDocs,
  } = useFormsManager()

  const collectionConfig = getEntityConfig({ collectionSlug })

  return (
    <div className={[`${baseClass}__buttons`, className].filter(Boolean).join(' ')}>
      {collectionConfig?.versions?.drafts && hasSavePermission && !isInitializing ? (
        <Button
          buttonStyle="secondary"
          disabled={isUploading}
          onClick={() => void saveAllDocs({ overrides: { _status: 'draft' } })}
        >
          {t('version:saveDraft')}
        </Button>
      ) : null}
      {collectionConfig?.versions?.drafts && hasPublishPermission && !isInitializing ? (
        <Button
          disabled={isUploading}
          onClick={() => void saveAllDocs({ overrides: { _status: 'published' } })}
        >
          {t('version:publish')}
        </Button>
      ) : null}

      {!collectionConfig?.versions?.drafts && hasSavePermission && !isInitializing ? (
        <Button disabled={isUploading} onClick={() => void saveAllDocs()}>
          {t('general:save')}
        </Button>
      ) : null}
    </div>
  )
}
