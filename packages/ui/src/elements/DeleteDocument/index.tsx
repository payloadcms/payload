'use client'
import type { SanitizedCollectionConfig } from 'payload'

import { useModal } from '@faceless-ui/modal'
import { getTranslation } from '@payloadcms/translations'
import { formatAdminURL } from 'payload/shared'
import * as qs from 'qs-esm'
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
import { PopupList } from '../Popup/index.js'
import { ReferenceWarning, useReferenceWarning } from '../ReferenceWarning/index.js'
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
  const { openModal } = useModal()
  const { reportUpdate } = useDocumentEvents()

  const modalSlug = `delete-${id}`
  const descriptionID = `${modalSlug}-description`
  const focusTrapOptions = useMemo(
    () => ({ initialFocus: () => document.getElementById(`${modalSlug}-cancel`) ?? false }),
    [modalSlug],
  )

  const [deletePermanently, setDeletePermanently] = useState(false)

  const permanentlyDelete = shouldPermanentlyDelete({
    deletePermanently,
    hasDeletePermission: Boolean(hasDeletePermission),
    hasTrashPermission: Boolean(hasTrashPermission),
  })
  const warning = useReferenceWarning({
    id,
    collectionSlug,
    enabled: collectionConfig.references,
    modalSlug,
    permanentlyDelete,
  })

  const addDefaultError = useCallback(() => {
    toast.error(t('error:deletingTitle', { title }))
  }, [t, title])

  const handleDelete = useCallback(async () => {
    if (id === undefined) {
      return
    }
    try {
      const url = formatAdminURL({
        apiRoute: api,
        path: `/${collectionSlug}/${encodeURIComponent(id)}${qs.stringify({ confirmReferences: warning.status === 'warning' || undefined }, { addQueryPrefix: true })}`,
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

      if (
        res.status === 409 &&
        json.errors?.some(
          (error: { data?: { code?: string } }) =>
            error.data?.code === 'REFERENCE_CONFIRMATION_REQUIRED',
        )
      ) {
        warning.showWarning()
        return false
      }

      if (res.status < 400) {
        setModified(false)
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
    permanentlyDelete,
    warning,
    setModified,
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
    return (
      <Fragment>
        <PopupList.Button id={buttonId} onClick={() => openModal(modalSlug)}>
          {t('general:delete')}
        </PopupList.Button>
        <ConfirmationModal
          aria-describedby={descriptionID}
          body={
            <Fragment>
              <span id={descriptionID}>
                <Translation
                  elements={{
                    '1': ({ children }) => <strong>{children}</strong>,
                  }}
                  i18nKey={
                    collectionConfig.trash && hasTrashPermission
                      ? 'general:aboutToTrash'
                      : 'general:aboutToDelete'
                  }
                  t={t}
                  variables={{
                    label: getTranslation(singularLabel, i18n),
                    title: titleFromProps || title || id,
                  }}
                />
              </span>
              <ReferenceWarning
                collectionSlug={collectionSlug}
                id={id}
                modalSlug={modalSlug}
                status={warning.status}
              />
              {collectionConfig.trash && hasTrashPermission && hasDeletePermission && (
                <CheckboxInput
                  checked={deletePermanently}
                  id="delete-forever"
                  label={t('general:deletePermanently')}
                  name="delete-forever"
                  onToggle={(e) => setDeletePermanently(e.target.checked)}
                  shouldHideLabelFromScreenReader
                />
              )}
            </Fragment>
          }
          className={baseClass}
          confirmButtonStyle={warning.status === 'warning' ? 'secondary' : undefined}
          confirmDisabled={warning.status === 'loading' || warning.status === 'error'}
          confirmingLabel={t('general:deleting')}
          confirmLabel={warning.status === 'warning' ? t('general:continueAnyway') : undefined}
          focusTrapOptions={focusTrapOptions}
          heading={t('general:confirmDeletion')}
          modalSlug={modalSlug}
          onConfirm={handleDelete}
          role="alertdialog"
        />
      </Fragment>
    )
  }

  return null
}
