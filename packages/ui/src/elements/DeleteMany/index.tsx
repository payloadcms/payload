'use client'
import type { ViewTypes, Where } from 'payload'

import { useModal } from '@faceless-ui/modal'
import { getTranslation } from '@payloadcms/translations'
import { formatAdminURL, mergeListSearchAndWhere } from 'payload/shared'
import * as qs from 'qs-esm'
import React from 'react'
import { toast } from 'sonner'

import { CheckboxInput } from '../../fields/Checkbox/Input.js'
import { useConfig } from '../../providers/Config/index.js'
import { useLocale } from '../../providers/Locale/index.js'
import { useTranslation } from '../../providers/Translation/index.js'
import { requests } from '../../utilities/api.js'
import { shouldPermanentlyDelete } from '../../utilities/shouldPermanentlyDelete.js'
import { ConfirmationModal } from '../ConfirmationModal/index.js'
import { ListSelectionButton } from '../ListSelection/index.js'
import { Translation } from '../Translation/index.js'

type AfterDeleteResult = {
  [relationTo: string]: {
    deletedCount: number
    errors: unknown[]
    ids: (number | string)[]
    totalCount: number
  }
}
export type DeleteManyProps = {
  /**
   * A callback function to be called after the delete request is completed.
   */
  afterDelete?: (result: AfterDeleteResult) => void
  confirmationBodyPadding?: React.ComponentProps<typeof ConfirmationModal>['bodyPadding']
  confirmationClassName?: string
  confirmationHeading?:
    | ((args: { permanentlyDelete: boolean }) => React.ReactNode)
    | React.ReactNode
  confirmationSize?: React.ComponentProps<typeof ConfirmationModal>['size']
  confirmButtonStyle?: React.ComponentProps<typeof ConfirmationModal>['confirmButtonStyle']
  confirmLabel?: ((args: { permanentlyDelete: boolean }) => string) | string
  /**
   * Whether the user has permission to permanently delete documents.
   * When false, the "delete permanently" checkbox will be hidden.
   */
  hasDeletePermission?: boolean
  /**
   * Whether the user has permission to trash (soft delete) documents.
   * When false and hasDeletePermission is true, only permanent delete is available.
   */
  hasTrashPermission?: boolean
  /**
   * When multiple DeleteMany components are rendered on the page, this will differentiate them.
   */
  modalPrefix?: string
  renderConfirmationContent?: (args: {
    deletePermanently: boolean
    isOpen: boolean
    modalSlug: string
    onReadyChange: (ready: boolean) => void
  }) => React.ReactNode
  /**
   * Optionally pass a search string to filter the documents to be deleted.
   *
   * This is intentionally passed as a prop so modals could pass in their own
   * search string that may not be stored in the URL.
   */
  renderConfirmationFooter?: (args: {
    canDeletePermanently: boolean
    deletePermanently: boolean
    onChange: (checked: boolean) => void
  }) => React.ReactNode
  search?: string
  /**
   * An object containing the relationTo as the key and an object with the following properties:
   * - all: boolean
   * - totalCount: number
   * - ids: (string | number)[]
   */
  selections: {
    [relationTo: string]: {
      all?: boolean
      ids?: (number | string)[]
      totalCount?: number
    }
  }
  trash?: boolean
  viewType?: ViewTypes
  /**
   * Optionally pass a where clause to filter the documents to be deleted.
   * This will be ignored if multiple relations are selected.
   *
   * This is intentionally passed as a prop so modals could pass in their own
   * where clause that may not be stored in the URL.
   */
  where?: Where
}

/**
 * Handles polymorphic document delete operations.
 *
 * If you are deleting monomorphic documents, shape your `selections` to match the polymorphic structure.
 */
export function DeleteMany({
  afterDelete,
  confirmationBodyPadding,
  confirmationClassName,
  confirmationHeading,
  confirmationSize,
  confirmButtonStyle,
  confirmLabel,
  hasDeletePermission = false,
  hasTrashPermission = false,
  modalPrefix,
  renderConfirmationContent,
  renderConfirmationFooter,
  search,
  selections,
  trash,
  viewType,
  where,
}: DeleteManyProps) {
  const { t } = useTranslation()

  const {
    config: {
      collections,
      routes: { api },
    },
  } = useConfig()

  const currentLocale = useLocale()
  const locale = currentLocale?.code
  const { i18n } = useTranslation()
  const { isModalOpen, openModal } = useModal()

  const [deletePermanently, setDeletePermanently] = React.useState(false)
  const [previewReady, setPreviewReady] = React.useState(false)
  const confirmManyDeleteDrawerSlug = `${modalPrefix ? `${modalPrefix}-` : ''}confirm-delete-many-docs`
  const descriptionID = `${confirmManyDeleteDrawerSlug}-description`

  const handleDelete = React.useCallback(async () => {
    const deletingOneCollection = Object.keys(selections).length === 1
    const result: AfterDeleteResult = {}

    for (const [relationTo, { all, ids = [] }] of Object.entries(selections)) {
      const collectionConfig = collections.find(({ slug }) => slug === relationTo)

      if (collectionConfig) {
        let whereConstraint: Where

        if (all) {
          // selecting all documents with optional where filter
          if (deletingOneCollection && where) {
            whereConstraint =
              viewType === 'trash'
                ? {
                    and: [
                      ...(Array.isArray(where.and) ? where.and : [where]),
                      { deletedAt: { exists: true } },
                    ],
                  }
                : where
          } else {
            whereConstraint =
              viewType === 'trash'
                ? {
                    and: [{ id: { not_equals: '' } }, { deletedAt: { exists: true } }],
                  }
                : {
                    id: { not_equals: '' },
                  }
          }
        } else {
          // selecting specific documents
          whereConstraint = {
            and: [
              { id: { in: ids } },
              ...(viewType === 'trash' ? [{ deletedAt: { exists: true } }] : []),
            ],
          }
        }

        const url = formatAdminURL({
          apiRoute: api,
          path: `/${relationTo}${qs.stringify(
            {
              limit: 0,
              locale,
              select: {},
              where: mergeListSearchAndWhere({
                collectionConfig,
                search,
                where: whereConstraint,
              }),
              ...(viewType === 'trash' ? { trash: true } : {}),
            },
            { addQueryPrefix: true },
          )}`,
        })

        const permanentlyDelete = shouldPermanentlyDelete({
          deletePermanently,
          hasDeletePermission,
          hasTrashPermission: Boolean(collectionConfig.trash) && hasTrashPermission,
          isTrashView: viewType === 'trash',
        })

        const deleteManyResponse = permanentlyDelete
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

        try {
          const { plural, singular } = collectionConfig.labels
          const json = await deleteManyResponse.json()

          const deletedDocs = json?.docs.length || 0
          const successLabel = deletedDocs > 1 ? plural : singular

          if (deleteManyResponse.status < 400 || deletedDocs > 0) {
            let successKey:
              | 'general:deletedCountSuccessfully'
              | 'general:permanentlyDeletedCountSuccessfully'
              | 'general:trashedCountSuccessfully'

            if (!permanentlyDelete) {
              successKey = 'general:trashedCountSuccessfully'
            } else if (viewType === 'trash' || (hasDeletePermission && deletePermanently)) {
              successKey = 'general:permanentlyDeletedCountSuccessfully'
            } else {
              successKey = 'general:deletedCountSuccessfully'
            }

            toast.success(
              t(successKey, {
                count: deletedDocs,
                label: getTranslation(successLabel, i18n),
              }),
            )
          }

          if (json?.errors.length > 0) {
            toast.error(json.message, {
              description: json.errors.map((error) => error.message).join('\n'),
            })
          }

          result[relationTo] = {
            deletedCount: deletedDocs,
            errors: json?.errors || null,
            ids: json?.docs.map((doc) => doc.id) || [],
            totalCount: json.totalDocs,
          }

          if (deleteManyResponse.status > 400 && json?.errors.length === 0) {
            toast.error(t('error:unknown'))
            result[relationTo].errors = [t('error:unknown')]
          }

          continue
        } catch (_err) {
          toast.error(t('error:unknown'))
          result[relationTo] = {
            deletedCount: 0,
            errors: [_err],
            ids: [],
            totalCount: 0,
          }
          continue
        }
      }
    }

    if (typeof afterDelete === 'function') {
      afterDelete(result)
    }
  }, [
    selections,
    afterDelete,
    collections,
    deletePermanently,
    hasDeletePermission,
    hasTrashPermission,
    locale,
    search,
    api,
    i18n,
    viewType,
    where,
    t,
  ])

  const { label: labelString, labelCount } = Object.entries(selections).reduce(
    (acc, [key, value], index, array) => {
      const collectionConfig = collections.find(({ slug }) => slug === key)
      if (collectionConfig) {
        const labelCount = acc.labelCount === undefined ? value.totalCount : acc.labelCount
        const collectionLabel = `${acc.labelCount !== undefined ? `${value.totalCount} ` : ''}${getTranslation(
          value.totalCount > 1 ? collectionConfig.labels.plural : collectionConfig.labels.singular,
          i18n,
        )}`

        let newLabel

        if (index === array.length - 1 && index !== 0) {
          newLabel = `${acc.label} and ${collectionLabel}`
        } else if (index > 0) {
          newLabel = `${acc.label}, ${collectionLabel}`
        } else {
          newLabel = collectionLabel
        }

        return {
          label: newLabel,
          labelCount,
        }
      }
      return acc
    },
    {
      label: '',
      labelCount: undefined,
    },
  )

  const permanentlyDeleteSelection = shouldPermanentlyDelete({
    deletePermanently,
    hasDeletePermission,
    hasTrashPermission: Boolean(trash) && hasTrashPermission,
    isTrashView: viewType === 'trash',
  })
  const permanentDeleteCheckbox =
    trash && hasTrashPermission && hasDeletePermission && viewType !== 'trash' ? (
      <CheckboxInput
        checked={deletePermanently}
        id="delete-forever"
        label={t('general:deletePermanently')}
        name="delete-forever"
        onToggle={(e) => {
          setPreviewReady(false)
          setDeletePermanently(e.target.checked)
        }}
      />
    ) : null

  return (
    <React.Fragment>
      <ListSelectionButton
        aria-label={t('general:delete')}
        className="delete-documents__toggle"
        onClick={() => {
          setPreviewReady(false)
          openModal(confirmManyDeleteDrawerSlug)
        }}
      >
        {t('general:delete')}
      </ListSelectionButton>
      <ConfirmationModal
        aria-describedby={renderConfirmationContent ? undefined : descriptionID}
        body={
          <React.Fragment>
            {!renderConfirmationContent && (
              <p id={descriptionID}>
                {viewType === 'trash' && trash && hasTrashPermission ? (
                  <Translation
                    elements={{
                      '0': ({ children }) => <strong>{children}</strong>,
                      '1': ({ children }) => <strong>{children}</strong>,
                    }}
                    i18nKey="general:aboutToPermanentlyDeleteTrash"
                    t={t}
                    variables={{
                      count: labelCount ?? 0,
                      label: labelString,
                    }}
                  />
                ) : !permanentlyDeleteSelection ? (
                  t('general:aboutToTrashCount', { count: labelCount, label: labelString })
                ) : (
                  t('general:aboutToDeleteCount', { count: labelCount, label: labelString })
                )}
              </p>
            )}
            {renderConfirmationContent?.({
              deletePermanently,
              isOpen: isModalOpen(confirmManyDeleteDrawerSlug),
              modalSlug: confirmManyDeleteDrawerSlug,
              onReadyChange: setPreviewReady,
            })}
            {!renderConfirmationContent && !renderConfirmationFooter && permanentDeleteCheckbox}
          </React.Fragment>
        }
        bodyPadding={confirmationBodyPadding}
        className={confirmationClassName}
        confirmButtonStyle={confirmButtonStyle}
        confirmDisabled={Boolean(renderConfirmationContent) && !previewReady}
        confirmingLabel={t('general:deleting')}
        confirmLabel={
          typeof confirmLabel === 'function'
            ? confirmLabel({ permanentlyDelete: permanentlyDeleteSelection })
            : confirmLabel
        }
        footerStart={renderConfirmationFooter?.({
          canDeletePermanently: Boolean(
            trash && hasTrashPermission && hasDeletePermission && viewType !== 'trash',
          ),
          deletePermanently,
          onChange: (checked) => {
            setPreviewReady(false)
            setDeletePermanently(checked)
          },
        })}
        heading={
          typeof confirmationHeading === 'function'
            ? confirmationHeading({ permanentlyDelete: permanentlyDeleteSelection })
            : (confirmationHeading ?? t('general:confirmDeletion'))
        }
        modalSlug={confirmManyDeleteDrawerSlug}
        onConfirm={handleDelete}
        size={confirmationSize}
      />
    </React.Fragment>
  )
}
