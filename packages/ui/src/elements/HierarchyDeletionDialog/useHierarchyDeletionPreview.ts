'use client'

import type { ClientCollectionConfig, Where } from 'payload'
import type {
  HierarchyDeletionPreviewModes,
  HierarchyDeletionPreviewRequest,
  HierarchyDeletionPreviewRequestsByMode,
  HierarchyDeletionPreviewSelection,
} from 'payload/internal'

import { useEffect, useState } from 'react'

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
  search?: string
  selections: HierarchyDeletionPreviewSelection
  viewType?: 'trash'
  where?: Where
}

function buildPreviewRequest({
  bulk,
  collections,
  deletePermanently,
  hasDeletePermission,
  hasTrashPermission,
  search,
  selections,
  viewType,
  where,
}: {
  deletePermanently: boolean
} & Pick<
  HierarchyDeletionPreviewArgs,
  | 'bulk'
  | 'collections'
  | 'hasDeletePermission'
  | 'hasTrashPermission'
  | 'search'
  | 'selections'
  | 'viewType'
  | 'where'
>): HierarchyDeletionPreviewRequest {
  return {
    bulk,
    permanentlyDelete: shouldPermanentlyDelete({
      deletePermanently,
      hasDeletePermission,
      hasTrashPermission: collections.every(({ trash }) => Boolean(trash)) && hasTrashPermission,
      isTrashView: viewType === 'trash',
    }),
    search,
    selections: Object.fromEntries(collections.map(({ slug }) => [slug, selections[slug]])),
    viewType,
    where,
  }
}

export function useHierarchyDeletionPreview({
  bulk,
  collections,
  hasDeletePermission,
  hasTrashPermission,
  isOpen,
  modalSlug,
  permanentlyDelete,
  search,
  selections,
  viewType,
  where,
}: HierarchyDeletionPreviewArgs) {
  const { serverFunction } = useServerFunctions()
  const { modalState } = useModal()
  const openedOn = modalState[modalSlug]?.openedOn
  const [preview, setPreview] = useState<{
    modes: HierarchyDeletionPreviewModes
    openedOn?: number
    requestKey: string
  }>()

  const requestParams = {
    bulk,
    collections,
    hasDeletePermission,
    hasTrashPermission,
    search,
    selections,
    viewType,
    where,
  }
  const previewRequestKey = JSON.stringify({
    permanent: buildPreviewRequest({
      ...requestParams,
      deletePermanently: true,
    }),
    trash: buildPreviewRequest({
      ...requestParams,
      deletePermanently: false,
    }),
  } satisfies HierarchyDeletionPreviewRequestsByMode)
  const selectedPreview =
    preview?.requestKey === previewRequestKey && (!isOpen || preview.openedOn === openedOn)
      ? preview.modes[permanentlyDelete ? 'permanent' : 'trash']
      : undefined
  const isPermanentDeletion = buildPreviewRequest({
    ...requestParams,
    deletePermanently: permanentlyDelete,
  }).permanentlyDelete

  const selectedIDs = Object.values(selections).flatMap(({ ids = [] }) => ids)
  const isSingleSelection =
    selectedIDs.length === 1 && !Object.values(selections).some(({ all }) => all)
  const singleItem = isSingleSelection ? selectedPreview?.items[0] : undefined
  const singleCollection = isSingleSelection ? collections[0] : undefined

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
  }, [isOpen, openedOn, previewRequestKey, serverFunction])

  return {
    isPermanentDeletion,
    openedOn,
    preview: selectedPreview,
    singleCollection,
    title: singleItem?.title ?? null,
  }
}
