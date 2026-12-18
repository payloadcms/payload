'use client'

import type { CollectionPreferences } from 'payload'

import { useRef, useState } from 'react'
import { toast } from 'sonner'

import type { DocumentLayout } from './index.js'

import { usePreferences } from '../../providers/Preferences/index.js'
import { useRouter } from '../../providers/RouterAdapter/index.js'
import { useTranslation } from '../../providers/Translation/index.js'

export function useDocumentLayout({
  collectionSlug,
  documentLayout = 'table',
}: {
  collectionSlug: string
  documentLayout?: DocumentLayout
}) {
  const { setPreference } = usePreferences()
  const router = useRouter()
  const { t } = useTranslation()
  const [layout, setLayout] = useState(documentLayout)
  const savedLayout = useRef(documentLayout)
  const latestWrite = useRef<null | Promise<void>>(null)

  const handleLayoutChange = async (nextLayout: DocumentLayout) => {
    setLayout(nextLayout)

    const write = setPreference<CollectionPreferences>(
      `collection-${collectionSlug}`,
      (preferences) => ({
        ...(preferences ?? {}),
        documentLayout: nextLayout,
      }),
    )
    latestWrite.current = write

    try {
      await write
      savedLayout.current = nextLayout
    } catch {
      if (latestWrite.current === write) {
        setLayout(savedLayout.current)
        toast.error(t('error:failedToSaveLayout'))
      }
      return
    }

    router.refresh()
  }

  return { handleLayoutChange, layout }
}
