import type { ClientCollectionConfig, ClientGlobalConfig } from 'payload'

import { createContext, use, useCallback, useEffect, useState } from 'react'

import { formatDocTitleWithSource } from '../../utilities/formatDocTitle/index.js'
import { useConfig } from '../Config/index.js'
import { useDocumentInfo } from '../DocumentInfo/index.js'
import { useTranslation } from '../Translation/index.js'

export type DocumentTitleContext = {
  isID?: boolean
  isPlaceholder: boolean
  setDocumentTitle: (title: string, options?: { isFallback: boolean }) => void
  title: string
}

const Context = createContext({} as DocumentTitleContext)

export const useDocumentTitle = (): DocumentTitleContext => use(Context)

export const DocumentTitleProvider: React.FC<{
  children: React.ReactNode
}> = ({ children }) => {
  const { id, collectionSlug, data, docConfig, globalSlug, initialData } = useDocumentInfo()

  const {
    config: {
      admin: { dateFormat },
    },
  } = useConfig()

  const { i18n } = useTranslation()

  const [{ isFallback, title }, setTitle] = useState(() =>
    formatDocTitleWithSource({
      collectionConfig: collectionSlug ? (docConfig as ClientCollectionConfig) : undefined,
      data: { ...(initialData || {}), id },
      dateFormat,
      fallback: id?.toString(),
      globalConfig: globalSlug ? (docConfig as ClientGlobalConfig) : undefined,
      i18n,
    }),
  )

  const setDocumentTitle = useCallback<DocumentTitleContext['setDocumentTitle']>(
    (title, options) => {
      setTitle({ isFallback: options?.isFallback ?? false, title })
    },
    [],
  )

  useEffect(() => {
    setTitle(
      formatDocTitleWithSource({
        collectionConfig: collectionSlug ? (docConfig as ClientCollectionConfig) : undefined,
        data: { ...data, id },
        dateFormat,
        fallback: id?.toString(),
        globalConfig: globalSlug ? (docConfig as ClientGlobalConfig) : undefined,
        i18n,
      }),
    )
  }, [data, dateFormat, i18n, id, collectionSlug, docConfig, globalSlug])

  const useAsTitle = collectionSlug && (docConfig as ClientCollectionConfig)?.admin?.useAsTitle
  const isID = id != null && (isFallback || useAsTitle === 'id') && String(title) === String(id)
  const isPlaceholder = title === i18n.t('general:untitled')

  return <Context value={{ isID, isPlaceholder, setDocumentTitle, title }}>{children}</Context>
}
