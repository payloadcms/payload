'use client'

import type { ClientCollectionConfig, JsonObject, TypeWithID } from 'payload'

import { getTranslation } from '@payloadcms/translations'
import { extractID, formatAdminURL, hasDraftsEnabled } from 'payload/shared'
import * as qs from 'qs-esm'
import { useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'

import type { HierarchyModalProps } from '../../../elements/Hierarchy/Modal/types.js'

import { useHierarchyModal } from '../../../elements/Hierarchy/Modal/useHierarchyModal.js'
import { ListSelectionButton } from '../../../elements/ListSelection/index.js'
import { useConfig } from '../../../providers/Config/index.js'
import { useLocale } from '../../../providers/Locale/index.js'
import { useRouteCache } from '../../../providers/RouteCache/index.js'
import { useRouter } from '../../../providers/RouterAdapter/index.js'
import { useTranslation } from '../../../providers/Translation/index.js'
import { requests } from '../../../utilities/api.js'

export function NestedDocMove({
  collection,
  ids,
  onSuccess,
  parentFieldName,
  parentID,
}: {
  collection: ClientCollectionConfig
  ids: (number | string)[]
  onSuccess: () => void
  parentFieldName: string
  parentID?: null | number | string
}) {
  const { i18n, t } = useTranslation()
  const { config } = useConfig()
  const locale = useLocale()
  const router = useRouter()
  const { clearRouteCache } = useRouteCache()
  const isMoving = useRef(false)
  const [isBusy, setIsBusy] = useState(false)
  const disabledIds = useMemo(() => new Set(ids), [ids])
  const [HierarchyModal, , { closeModal, openModal }] = useHierarchyModal({
    disabledIds,
    hierarchyCollectionSlug: collection.slug,
  })
  const saveAsDraft = hasDraftsEnabled(collection)
  const count = ids.length
  const label = getTranslation(
    count === 1 ? collection.labels.singular : collection.labels.plural,
    i18n,
  )

  async function moveDocuments({ destination }: { destination: null | number | string }) {
    if (isMoving.current) {
      return
    }
    isMoving.current = true
    setIsBusy(true)

    try {
      const isBulkMove = count > 1
      const query = qs.stringify(
        {
          depth: 0,
          draft: saveAsDraft ? true : undefined,
          locale: locale?.code,
          where: isBulkMove ? { id: { in: ids } } : undefined,
        },
        { addQueryPrefix: true },
      )
      const documentPath = isBulkMove ? '' : `/${encodeURIComponent(ids[0])}`
      const response = await requests.patch(
        formatAdminURL({
          apiRoute: config.routes.api,
          path: `/${collection.slug}${documentPath}${query}`,
          serverURL: config.serverURL,
        }),
        {
          body: JSON.stringify({ [parentFieldName]: destination }),
          credentials: 'include',
          headers: { 'Accept-Language': i18n.language, 'Content-Type': 'application/json' },
        },
      )
      const { doc, docs, errors } = (await response.json()) as {
        doc?: JsonObject & TypeWithID
        docs?: (JsonObject & TypeWithID)[]
        errors?: { data?: { errors?: { message: string }[] }; message?: string }[]
      }
      const movedCount = (docs ?? (doc ? [doc] : [])).filter(
        (moved) =>
          disabledIds.has(moved.id) && (extractID(moved[parentFieldName]) ?? null) === destination,
      ).length

      if (movedCount > 0) {
        closeModal()
        clearRouteCache()
        router.refresh()
      }

      if (response.ok && movedCount === count) {
        toast.success(t('general:updatedSuccessfully'))
        onSuccess()
      } else {
        const errorMessage = errors?.[0]?.data?.errors?.[0]?.message ?? errors?.[0]?.message
        toast.error(
          t('error:unableToUpdateCount', { count: count - movedCount, label, total: count }),
          { description: errorMessage },
        )
      }
    } catch {
      toast.error(t('error:unknown'))
    } finally {
      isMoving.current = false
      setIsBusy(false)
    }
  }

  const onSave: HierarchyModalProps['onSave'] = ({ selections }) => {
    const destination = selections.values().next().value

    if (destination) {
      void moveDocuments({ destination: destination.id })
    }
  }

  return (
    <>
      <ListSelectionButton onClick={openModal}>{t('general:move')}</ListSelectionButton>
      <HierarchyModal
        confirmLabel={t(saveAsDraft ? 'version:saveDraft' : 'general:move')}
        confirmMoveToRoot
        initialSelections={parentID == null ? undefined : [parentID]}
        isBusy={isBusy}
        onMoveToRoot={() => void moveDocuments({ destination: null })}
        onSave={onSave}
        showMoveToRoot={parentID !== null}
        title={t('general:moveCount', { count, label })}
      />
    </>
  )
}
