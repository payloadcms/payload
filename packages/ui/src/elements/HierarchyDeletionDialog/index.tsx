'use client'

import type { ComponentProps } from 'react'

import React from 'react'

import type { HierarchyDeletionPreviewArgs } from './useHierarchyDeletionPreview.js'

import { useTranslation } from '../../providers/Translation/index.js'
import { useDialogContext } from '../Dialog/context.js'
import {
  DialogCancel,
  DialogConfirm,
  DialogFooter,
  DialogHeader,
  DialogModal,
} from '../Dialog/index.js'
import { HierarchyDeletionWarning } from '../HierarchyDeletionWarning/index.js'
import { Switch } from '../Switch/index.js'
import { useHierarchyDeletionPreview } from './useHierarchyDeletionPreview.js'
import './index.css'

type Props = Pick<
  HierarchyDeletionPreviewArgs,
  | 'bulk'
  | 'collections'
  | 'hasDeletePermission'
  | 'hasTrashPermission'
  | 'isOpen'
  | 'selections'
  | 'viewType'
> & {
  focusTrapOptions?: ComponentProps<typeof DialogModal>['focusTrapOptions']
  modalSlug: string
  onConfirm: () => Promise<void> | void
  onDeletePermanentlyChange?: (checked: boolean) => void
  permanentlyDelete: boolean
  title?: string
}

export function HierarchyDeletionDialog({
  bulk,
  collections,
  focusTrapOptions,
  hasDeletePermission,
  hasTrashPermission,
  isOpen,
  modalSlug,
  onConfirm,
  onDeletePermanentlyChange,
  permanentlyDelete,
  selections,
  title,
  viewType,
}: Props) {
  const { t } = useTranslation()
  const {
    isPermanentDeletion,
    openedOn,
    preview,
    singleCollection,
    title: selectedTitle,
  } = useHierarchyDeletionPreview({
    bulk,
    collections,
    hasDeletePermission,
    hasTrashPermission,
    isOpen,
    modalSlug,
    permanentlyDelete,
    selections,
    viewType,
  })
  const warningID = `${modalSlug}-hierarchy-warning`
  const documentTitle = title || selectedTitle
  const canSkipTrash = Boolean(
    onDeletePermanentlyChange &&
    hasDeletePermission &&
    hasTrashPermission &&
    collections.every((collection) => collection.trash) &&
    viewType !== 'trash',
  )

  return (
    <DialogModal
      aria-describedby={warningID}
      className="hierarchy-deletion-dialog"
      focusTrapOptions={focusTrapOptions}
      role="alertdialog"
      size="medium"
      slug={modalSlug}
    >
      <DialogHeader
        showClose
        title={
          documentTitle
            ? isPermanentDeletion
              ? t('general:deleteLabel', { label: `"${documentTitle}"` })
              : t('hierarchy:trashTitle', { title: documentTitle })
            : t(isPermanentDeletion ? 'general:permanentlyDelete' : 'hierarchy:trashSelection')
        }
      />
      <div className="hierarchy-deletion-dialog__body">
        <HierarchyDeletionWarning
          collections={collections}
          id={warningID}
          isPermanentDeletion={isPermanentDeletion}
          openedOn={openedOn}
          preview={preview}
          singleCollection={singleCollection}
        />
      </div>
      <DialogFooter>
        <HierarchyDeletionActions
          confirmDisabled={preview?.status !== 'ready'}
          confirmLabel={t(
            isPermanentDeletion
              ? viewType === 'trash'
                ? 'general:permanentlyDelete'
                : 'general:delete'
              : 'hierarchy:moveToTrash',
          )}
          onConfirm={onConfirm}
        >
          {canSkipTrash && (
            <Switch
              checked={permanentlyDelete}
              id="delete-forever"
              label={t('general:deletePermanently')}
              onChange={(checked) => onDeletePermanentlyChange?.(checked)}
            />
          )}
        </HierarchyDeletionActions>
      </DialogFooter>
    </DialogModal>
  )
}

function HierarchyDeletionActions({
  children,
  confirmDisabled,
  confirmLabel,
  onConfirm,
}: {
  children: React.ReactNode
  confirmDisabled: boolean
  confirmLabel: string
  onConfirm: Props['onConfirm']
}) {
  const { isConfirming } = useDialogContext()
  const { t } = useTranslation()
  return (
    <div className="hierarchy-deletion-dialog__footer">
      {children && (
        <fieldset className="hierarchy-deletion-dialog__toggle" disabled={isConfirming}>
          {children}
        </fieldset>
      )}
      <div className="hierarchy-deletion-dialog__actions">
        <DialogCancel />
        <DialogConfirm
          buttonStyle="destructive"
          disabled={confirmDisabled}
          label={confirmLabel}
          loadingLabel={t('general:deleting')}
          onClick={onConfirm}
        />
      </div>
    </div>
  )
}
