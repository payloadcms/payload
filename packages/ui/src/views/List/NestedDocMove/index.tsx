'use client'

import type { ClientCollectionConfig } from 'payload'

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
  id,
  collection,
  onSuccess,
  parentFieldName,
  parentID,
}: {
  collection: ClientCollectionConfig
  id: number | string
  onSuccess: () => void
  parentFieldName: string
  parentID: null | number | string
}) {
  const { i18n, t } = useTranslation()
  const { config } = useConfig()
  const locale = useLocale()
  const router = useRouter()
  const { clearRouteCache } = useRouteCache()
  const isMoving = useRef(false)
  const [isBusy, setIsBusy] = useState(false)
  const disabledIds = useMemo(() => new Set([id]), [id])
  const [HierarchyModal, , { closeModal, openModal }] = useHierarchyModal({
    disabledIds,
    hierarchyCollectionSlug: collection.slug,
  })
  const saveAsDraft = hasDraftsEnabled(collection)

  async function moveDocument({ destination }: { destination: null | number | string }) {
    if (isMoving.current) {
      return
    }
    isMoving.current = true
    setIsBusy(true)

    try {
      const query = qs.stringify(
        { draft: saveAsDraft ? true : undefined, locale: locale?.code },
        { addQueryPrefix: true },
      )
      const response = await requests.patch(
        formatAdminURL({
          apiRoute: config.routes.api,
          path: `/${collection.slug}/${encodeURIComponent(id)}${query}`,
          serverURL: config.serverURL,
        }),
        {
          body: JSON.stringify({ [parentFieldName]: destination }),
          credentials: 'include',
          headers: { 'Accept-Language': i18n.language, 'Content-Type': 'application/json' },
        },
      )
      const { doc, errors } = await response.json()
      if (!response.ok || !doc || (extractID(doc[parentFieldName]) ?? null) !== destination) {
        const message = errors?.[0]?.data?.errors?.[0]?.message ?? errors?.[0]?.message
        toast.error(message || t('error:unknown'))
        return
      }

      closeModal()
      toast.success(t('general:updatedSuccessfully'))
      clearRouteCache()
      router.refresh()
      onSuccess()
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
      void moveDocument({ destination: destination.id })
    }
  }

  return (
    <>
      <ListSelectionButton onClick={openModal}>{t('general:move')}</ListSelectionButton>
      <HierarchyModal
        confirmLabel={t(saveAsDraft ? 'hierarchy:saveMoveAsDraft' : 'general:move')}
        confirmMoveToRoot
        description={saveAsDraft ? t('hierarchy:draftMoveDescription') : undefined}
        initialSelections={parentID === null ? undefined : [parentID]}
        isBusy={isBusy}
        onMoveToRoot={() => void moveDocument({ destination: null })}
        onSave={onSave}
        showMoveToRoot={parentID !== null}
        title={t('general:moveCount', {
          count: 1,
          label: getTranslation(collection.labels.singular, i18n),
        })}
      />
    </>
  )
}
