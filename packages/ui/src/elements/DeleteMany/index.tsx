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
import { Button } from '../Button/index.js'
import { ConfirmationModal } from '../ConfirmationModal/index.js'
import { ListSelectionButton } from '../ListSelection/index.js'
import { ReferenceWarningBanner } from '../ReferenceWarning/index.js'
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
  renderTrigger?: (open: () => void) => React.ReactNode
  /**
   * Optionally pass a search string to filter the documents to be deleted.
   *
   * This is intentionally passed as a prop so modals could pass in their own
   * search string that may not be stored in the URL.
   */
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
  hasDeletePermission = false,
  hasTrashPermission = false,
  modalPrefix,
  renderTrigger,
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
      routes: { admin, api },
    },
  } = useConfig()

  const currentLocale = useLocale()
  const locale = currentLocale?.code
  const { i18n } = useTranslation()
  const { modalState, openModal } = useModal()

  const [deletePermanently, setDeletePermanently] = React.useState(false)
  const confirmManyDeleteDrawerSlug = `${modalPrefix ? `${modalPrefix}-` : ''}confirm-delete-many-docs`
  const descriptionID = React.useId()

  const [review, setReview] = React.useState<{
    pending: Record<string, (number | string)[]>
    result: AfterDeleteResult
  }>()
  const visibleReview = React.useMemo(() => {
    const next = review && Object.entries(review.pending)[0]
    return next && { ids: next[1].slice(0, 50), relationTo: next[0] }
  }, [review])
  const partialResult = React.useRef<AfterDeleteResult | undefined>(undefined)
  const isOpen = Boolean(modalState[confirmManyDeleteDrawerSlug]?.isOpen)
  React.useEffect(() => {
    if (!isOpen && partialResult.current) {
      const result = partialResult.current
      partialResult.current = undefined
      afterDelete?.(result)
    }
  }, [afterDelete, isOpen, review])

  const hasTrackedCollection = Object.keys(selections).some(
    (slug) => collections.find((collection) => collection.slug === slug)?.references,
  )
  const focusTrapOptions = React.useMemo(
    () => ({
      initialFocus: () => document.getElementById(`${confirmManyDeleteDrawerSlug}-cancel`) ?? false,
    }),
    [confirmManyDeleteDrawerSlug],
  )

  const handleDelete = React.useCallback(async () => {
    const deletingOneCollection = Object.keys(selections).length === 1
    const result: AfterDeleteResult = { ...review?.result }
    const pending: Record<string, (number | string)[]> = {}
    const batches: { all?: boolean; ids?: (number | string)[]; relationTo: string }[] = []
    if (review && visibleReview) {
      Object.assign(pending, review.pending)
      const remaining = review.pending[visibleReview.relationTo]!.slice(visibleReview.ids.length)
      if (remaining.length) {
        pending[visibleReview.relationTo] = remaining
      } else {
        delete pending[visibleReview.relationTo]
      }
      batches.push(visibleReview)
    } else {
      batches.push(
        ...Object.entries(selections).map(([relationTo, selection]) => ({
          ...selection,
          relationTo,
        })),
      )
    }

    for (const { all, ids = [], relationTo } of batches) {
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
              confirmReferenceIDs: review ? ids : undefined,
              limit: 0,
              locale,
              select: {},
              where: mergeListSearchAndWhere({
                collectionConfig,
                search,
                where:
                  review && deletingOneCollection && where
                    ? { and: [where, whereConstraint] }
                    : whereConstraint,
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

          const deletedDocs = json?.docs?.length || 0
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

          const errors = (json.errors ?? []).filter((error) => {
            if (error.code === 'REFERENCE_CONFIRMATION_REQUIRED') {
              ;(pending[relationTo] ??= []).push(error.id)
              return false
            }
            return true
          })
          if (errors.length) {
            toast.error(json.message, {
              description: errors.map((error) => error.message).join('\n'),
            })
          }

          const previous = result[relationTo]
          result[relationTo] = {
            deletedCount: (previous?.deletedCount ?? 0) + deletedDocs,
            errors: [...(previous?.errors ?? []), ...errors],
            ids: [...(previous?.ids ?? []), ...(json.docs ?? []).map((doc) => doc.id)],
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

    if (Object.keys(pending).length) {
      partialResult.current = result
      setReview({ pending, result })
      return false
    }

    partialResult.current = undefined
    setReview(undefined)
    if (typeof afterDelete === 'function') {
      afterDelete(result)
    }
  }, [
    review,
    visibleReview,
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

  const open = () => {
    setReview(undefined)
    openModal(confirmManyDeleteDrawerSlug)
  }

  return (
    <React.Fragment>
      {renderTrigger ? (
        renderTrigger(open)
      ) : (
        <ListSelectionButton
          aria-label={t('general:delete')}
          className="delete-documents__toggle"
          onClick={open}
        >
          {t('general:delete')}
        </ListSelectionButton>
      )}
      <ConfirmationModal
        aria-describedby={descriptionID}
        body={
          <React.Fragment>
            <p id={descriptionID}>
              {trash && hasTrashPermission ? (
                viewType === 'trash' ? (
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
                ) : (
                  t('general:aboutToTrashCount', { count: labelCount, label: labelString })
                )
              ) : (
                t('general:aboutToDeleteCount', { count: labelCount, label: labelString })
              )}
            </p>
            {visibleReview && (
              <>
                <ReferenceWarningBanner />
                <ul className="reference-warning__targets">
                  {visibleReview.ids.map((id) => (
                    <li key={id}>
                      <Button
                        buttonStyle="secondary"
                        el="link"
                        margin={false}
                        to={formatAdminURL({
                          adminRoute: admin,
                          path: `/collections/${visibleReview.relationTo}/${viewType === 'trash' ? 'trash/' : ''}${encodeURIComponent(id)}/references`,
                        })}
                      >
                        {Object.keys(selections).length > 1
                          ? `${visibleReview.relationTo} / ${id}`
                          : id}
                      </Button>
                    </li>
                  ))}
                </ul>
              </>
            )}
            {!review &&
              trash &&
              hasTrashPermission &&
              hasDeletePermission &&
              viewType !== 'trash' && (
                <CheckboxInput
                  checked={deletePermanently}
                  id="delete-forever"
                  label={t('general:deletePermanently')}
                  name="delete-forever"
                  onToggle={(e) => setDeletePermanently(e.target.checked)}
                />
              )}
          </React.Fragment>
        }
        confirmButtonStyle={hasTrackedCollection ? 'secondary' : undefined}
        confirmingLabel={t('general:deleting')}
        confirmLabel={
          review
            ? t('general:continueAnyway')
            : hasTrackedCollection
              ? t('general:referenceSafeSubset')
              : undefined
        }
        focusTrapOptions={hasTrackedCollection ? focusTrapOptions : undefined}
        heading={t('general:confirmDeletion')}
        modalSlug={confirmManyDeleteDrawerSlug}
        onConfirm={handleDelete}
        role={hasTrackedCollection ? 'alertdialog' : undefined}
      />
    </React.Fragment>
  )
}
