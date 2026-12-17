'use client'
import type { SanitizedCollectionConfig } from 'payload'

import { useModal } from '@faceless-ui/modal'
import { getTranslation } from '@payloadcms/translations'
import { formatAdminURL } from 'payload/shared'
import React, { Fragment, useCallback, useMemo, useState } from 'react'
import { toast } from 'sonner'

import type { DocumentDrawerContextType } from '../DocumentDrawer/Provider.js'

import { CheckboxInput } from '../../fields/Checkbox/Input.js'
import { useForm } from '../../forms/Form/context.js'
import { useConfig } from '../../providers/Config/index.js'
import { useDocumentEvents } from '../../providers/DocumentEvents/index.js'
import { useDocumentInfo } from '../../providers/DocumentInfo/index.js'
import { useDocumentTitle } from '../../providers/DocumentTitle/index.js'
import { useRouter } from '../../providers/RouterAdapter/index.js'
import { useRouteTransition } from '../../providers/RouteTransition/index.js'
import { useTranslation } from '../../providers/Translation/index.js'
import { requests } from '../../utilities/api.js'
import { shouldPermanentlyDelete } from '../../utilities/shouldPermanentlyDelete.js'
import { ConfirmationModal } from '../ConfirmationModal/index.js'
import { HierarchyDeletionWarning } from '../HierarchyDeletionWarning/index.js'
import { PopupList } from '../Popup/index.js'
import { Switch } from '../Switch/index.js'
import { Translation } from '../Translation/index.js'

const baseClass = 'delete-document'

export type Props = {
  readonly buttonId?: string
  readonly collectionSlug: SanitizedCollectionConfig['slug']
  readonly id?: string
  readonly onDelete?: DocumentDrawerContextType['onDelete']
  readonly redirectAfterDelete?: boolean
  readonly singularLabel: SanitizedCollectionConfig['labels']['singular']
  readonly title?: string
  readonly useAsTitle: SanitizedCollectionConfig['admin']['useAsTitle']
}

export const DeleteDocument: React.FC<Props> = (props) => {
  const {
    id,
    buttonId,
    collectionSlug,
    onDelete,
    redirectAfterDelete = true,
    singularLabel,
    title: titleFromProps,
  } = props

  const {
    config: {
      routes: { admin: adminRoute, api },
    },
    getEntityConfig,
  } = useConfig()

  const collectionConfig = getEntityConfig({ collectionSlug })

  const { hasDeletePermission, hasTrashPermission } = useDocumentInfo()
  const { setModified } = useForm()
  const router = useRouter()
  const { i18n, t } = useTranslation()
  const { title } = useDocumentTitle()
  const { startRouteTransition } = useRouteTransition()
  const { isModalOpen, openModal } = useModal()
  const { reportUpdate } = useDocumentEvents()

  const modalSlug = `delete-${id}`
  const descriptionID = `${modalSlug}-description`
  const warningID = `${modalSlug}-hierarchy-warning`
  const focusTrapOptions = useMemo(
    () => ({ initialFocus: () => document.getElementById(`${modalSlug}-cancel`) ?? false }),
    [modalSlug],
  )

  const [deletePermanently, setDeletePermanently] = useState(false)
  const [previewReady, setPreviewReady] = useState(false)

  const addDefaultError = useCallback(() => {
    toast.error(t('error:deletingTitle', { title }))
  }, [t, title])

  const handleDelete = useCallback(async () => {
    setModified(false)

    const permanentlyDelete = shouldPermanentlyDelete({
      deletePermanently,
      hasDeletePermission,
      hasTrashPermission,
    })

    try {
      const url = formatAdminURL({
        apiRoute: api,
        path: `/${collectionSlug}/${id}`,
      })
      const res = permanentlyDelete
        ? await requests.delete(url, {
            headers: {
              'Accept-Language': i18n.language,
              'Content-Type': 'application/json',
            },
          })
        : await requests.patch(url, {
            body: JSON.stringify({
              deletedAt: new Date().toISOString(),
            }),
            headers: {
              'Accept-Language': i18n.language,
              'Content-Type': 'application/json',
            },
          })

      const json = await res.json()

      if (res.status < 400) {
        toast.success(
          t(permanentlyDelete ? 'general:titleDeleted' : 'general:titleTrashed', {
            label: getTranslation(singularLabel, i18n),
            title,
          }) || json.message,
        )

        // A trashed document also disappears from default queries, so both permanent
        // deletes and trashing report as a `delete` event.
        const deleteEvent = {
          id,
          entitySlug: collectionSlug,
          operation: 'delete' as const,
          updatedAt: new Date().toISOString(),
        }

        if (redirectAfterDelete) {
          // Navigating away tears this surface down, so just notify other surfaces.
          reportUpdate(deleteEvent)

          return startRouteTransition(() =>
            router.push(formatAdminURL({ adminRoute, path: `/collections/${collectionSlug}` })),
          )
        }

        if (typeof onDelete === 'function') {
          await onDelete({ id, collectionConfig })
        }

        reportUpdate(deleteEvent)

        return
      }

      if (json.errors) {
        json.errors.forEach((error) => toast.error(error.message))
      } else {
        addDefaultError()
      }

      return
    } catch (_err) {
      return addDefaultError()
    }
  }, [
    deletePermanently,
    setModified,
    hasDeletePermission,
    hasTrashPermission,
    api,
    collectionSlug,
    id,
    t,
    singularLabel,
    addDefaultError,
    i18n,
    title,
    router,
    adminRoute,
    redirectAfterDelete,
    onDelete,
    collectionConfig,
    startRouteTransition,
    reportUpdate,
  ])

  if (id) {
    const permanentDeleteCheckbox =
      collectionConfig.trash && hasTrashPermission && hasDeletePermission ? (
        <CheckboxInput
          checked={deletePermanently}
          id="delete-forever"
          label={t('general:deletePermanently')}
          name="delete-forever"
          onToggle={(e) => {
            setPreviewReady(false)
            setDeletePermanently(e.target.checked)
          }}
          shouldHideLabelFromScreenReader
        />
      ) : null

    return (
      <Fragment>
        <PopupList.Button
          id={buttonId}
          onClick={() => {
            setPreviewReady(false)
            openModal(modalSlug)
          }}
        >
          {t('general:delete')}
        </PopupList.Button>
        <ConfirmationModal
          aria-describedby={collectionConfig.hierarchy ? warningID : descriptionID}
          body={
            <Fragment>
              {!collectionConfig.hierarchy && (
                <span id={descriptionID}>
                  <Translation
                    elements={{
                      '1': ({ children }) => <strong>{children}</strong>,
                    }}
                    i18nKey={
                      shouldPermanentlyDelete({
                        deletePermanently,
                        hasDeletePermission,
                        hasTrashPermission,
                      })
                        ? 'general:aboutToDelete'
                        : 'general:aboutToTrash'
                    }
                    t={t}
                    variables={{
                      label: getTranslation(singularLabel, i18n),
                      title: titleFromProps || title || id,
                    }}
                  />
                </span>
              )}
              {collectionConfig.hierarchy ? (
                <HierarchyDeletionWarning
                  collections={[collectionConfig]}
                  hasDeletePermission={hasDeletePermission}
                  hasTrashPermission={hasTrashPermission}
                  id={warningID}
                  isOpen={isModalOpen(modalSlug)}
                  modalSlug={modalSlug}
                  onReadyChange={setPreviewReady}
                  permanentlyDelete={deletePermanently}
                  selections={{ [collectionSlug]: { ids: [id] } }}
                />
              ) : (
                permanentDeleteCheckbox
              )}
            </Fragment>
          }
          bodyPadding={collectionConfig.hierarchy ? 'full' : undefined}
          className={
            collectionConfig.hierarchy ? `${baseClass} hierarchy-deletion-dialog` : baseClass
          }
          confirmButtonStyle={collectionConfig.hierarchy ? 'destructive' : undefined}
          confirmDisabled={Boolean(collectionConfig.hierarchy) && !previewReady}
          confirmingLabel={t('general:deleting')}
          confirmLabel={
            collectionConfig.hierarchy
              ? t(
                  shouldPermanentlyDelete({
                    deletePermanently,
                    hasDeletePermission,
                    hasTrashPermission,
                  })
                    ? 'general:delete'
                    : 'hierarchy:moveToTrash',
                )
              : undefined
          }
          focusTrapOptions={focusTrapOptions}
          footerStart={
            collectionConfig.hierarchy &&
            collectionConfig.trash &&
            hasTrashPermission &&
            hasDeletePermission ? (
              <Switch
                checked={deletePermanently}
                id="delete-forever"
                label={t('general:deletePermanently')}
                onChange={(checked) => {
                  setPreviewReady(false)
                  setDeletePermanently(checked)
                }}
              />
            ) : undefined
          }
          heading={
            collectionConfig.hierarchy
              ? shouldPermanentlyDelete({
                  deletePermanently,
                  hasDeletePermission,
                  hasTrashPermission,
                })
                ? t('general:deleteLabel', { label: `"${titleFromProps || title || id}"` })
                : t('hierarchy:trashTitle', { title: titleFromProps || title || id })
              : t('general:confirmDeletion')
          }
          modalSlug={modalSlug}
          onConfirm={handleDelete}
          role="alertdialog"
          size={collectionConfig.hierarchy ? 'medium' : undefined}
        />
      </Fragment>
    )
  }

  return null
}
