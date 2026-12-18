'use client'

import type { ClientCollectionConfig } from 'payload'
import type {
  HierarchyDeletionPreviewModes,
  HierarchyDeletionPreviewRequestsByMode,
  HierarchyDeletionPreviewSelection,
} from 'payload/internal'

import { useEffect, useState } from 'react'

import { useLocale } from '../../providers/Locale/index.js'
import { useServerFunctions } from '../../providers/ServerFunctions/index.js'
import { shouldPermanentlyDelete } from '../../utilities/shouldPermanentlyDelete.js'
import { useModal } from '../Modal/index.js'

const minimumLoadingTime = 350

export type HierarchyDeletionPreviewArgs = {
  bulk?: boolean
  collections: ClientCollectionConfig[]
  hasDeletePermission: boolean
  hasTrashPermission: boolean
  isOpen: boolean
  modalSlug: string
  permanentlyDelete: boolean
  selections: HierarchyDeletionPreviewSelection
  viewType?: 'trash'
}

export function useHierarchyDeletionPreview({
  bulk,
  collections,
  hasDeletePermission,
  hasTrashPermission,
  isOpen,
  modalSlug,
  permanentlyDelete,
  selections,
  viewType,
}: HierarchyDeletionPreviewArgs) {
  const { serverFunction } = useServerFunctions()
  const localeCode = useLocale()?.code
  const { modalState } = useModal()
  const openedOn = modalState[modalSlug]?.openedOn
  const [preview, setPreview] = useState<{
    localeCode?: string
    modes: HierarchyDeletionPreviewModes
    openedOn?: number
    requestKey: string
  }>()

  const deletionOptions = {
    hasDeletePermission,
    hasTrashPermission: collections.some(({ trash }) => Boolean(trash)) && hasTrashPermission,
    isTrashView: viewType === 'trash',
  }
  const request = {
    bulk,
    selections: Object.fromEntries(collections.map(({ slug }) => [slug, selections[slug]])),
    viewType,
  }
  const requestsByMode = {
    permanent: {
      ...request,
      permanentlyDelete: shouldPermanentlyDelete({ ...deletionOptions, deletePermanently: true }),
    },
    trash: {
      ...request,
      permanentlyDelete: shouldPermanentlyDelete({ ...deletionOptions, deletePermanently: false }),
    },
  } satisfies HierarchyDeletionPreviewRequestsByMode
  const previewMode = permanentlyDelete ? 'permanent' : 'trash'
  const previewRequestKey = JSON.stringify(requestsByMode)
  const selectedPreview =
    preview?.requestKey === previewRequestKey &&
    preview.localeCode === localeCode &&
    (!isOpen || preview.openedOn === openedOn)
      ? preview.modes[previewMode]
      : undefined
  const isPermanentDeletion = requestsByMode[previewMode].permanentlyDelete

  const selectedIDs = Object.values(selections).flatMap(({ ids }) => ids)
  const isSingleSelection = selectedIDs.length === 1
  const singleItem = isSingleSelection ? selectedPreview?.items[0] : undefined

  useEffect(() => {
    if (!isOpen) {
      return
    }

    let cancelled = false
    let showPreviewTimeout: number | undefined
    const requestStartedAt = Date.now()
    const showPreview = ({ modes }: { modes: HierarchyDeletionPreviewModes }) => {
      if (cancelled) {
        return
      }
      const updatePreview = () => {
        if (!cancelled) {
          setPreview({
            localeCode,
            modes,
            openedOn,
            requestKey: previewRequestKey,
          })
        }
      }
      const remainingTime = minimumLoadingTime - (Date.now() - requestStartedAt)

      if (remainingTime > 0) {
        showPreviewTimeout = window.setTimeout(updatePreview, remainingTime)
      } else {
        updatePreview()
      }
    }

    void (async () => {
      try {
        const { modes } = (await serverFunction({
          name: 'get-hierarchy-deletion-preview',
          args: {
            requestsByMode: JSON.parse(previewRequestKey) as HierarchyDeletionPreviewRequestsByMode,
          },
        })) as {
          modes: HierarchyDeletionPreviewModes
        }
        showPreview({ modes })
      } catch {
        showPreview({
          modes: {
            permanent: {
              hasMoreRoots: false,
              hitTotalLimit: false,
              items: [],
              status: 'error',
            },
            trash: {
              hasMoreRoots: false,
              hitTotalLimit: false,
              items: [],
              status: 'error',
            },
          },
        })
      }
    })()

    return () => {
      cancelled = true
      window.clearTimeout(showPreviewTimeout)
    }
  }, [isOpen, localeCode, openedOn, previewRequestKey, serverFunction])

  return {
    canSkipTrash:
      requestsByMode.trash.permanentlyDelete !== requestsByMode.permanent.permanentlyDelete,
    isPermanentDeletion,
    openedOn,
    preview: selectedPreview,
    title: singleItem?.title ?? null,
  }
}
