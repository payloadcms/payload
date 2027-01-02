'use client'
import type { DocumentPreferences, User } from 'payload'

import { formatAdminURL } from 'payload/shared'
import * as qs from 'qs-esm'
import React, { createContext, use, useCallback, useEffect, useMemo, useRef, useState } from 'react'

import type { DocumentInfoContext, DocumentInfoProps, SaveUploadProgress } from './types.js'

import { useControllableState } from '../../hooks/useControllableState.js'
import { useAuth } from '../../providers/Auth/index.js'
import { requests } from '../../utilities/api.js'
import { useBranchParam } from '../Branch/index.js'
import { useConfig } from '../Config/index.js'
import { DocumentTitleProvider } from '../DocumentTitle/index.js'
import { useLocale, useLocaleLoading } from '../Locale/index.js'
import { usePreferences } from '../Preferences/index.js'
import { useTranslation } from '../Translation/index.js'
import { UploadEditsProvider, useUploadEdits } from '../UploadEdits/index.js'
import { useGetDocPermissions } from './useGetDocPermissions.js'

const Context = createContext({} as DocumentInfoContext)

export type * from './types.js'

export const useDocumentInfo = (): DocumentInfoContext => use(Context)

const DocumentInfo: React.FC<
  {
    readonly children: React.ReactNode
  } & DocumentInfoProps
> = ({ children, ...props }) => {
  const {
    id,
    collectionSlug,
    currentEditor: currentEditorFromProps,
    docPermissions: docPermissionsFromProps,
    frontendURL: frontendURLFromProps,
    globalSlug,
    hasPublishedDoc: hasPublishedDocFromProps,
    hasPublishPermission: hasPublishPermissionFromProps,
    hasSavePermission: hasSavePermissionFromProps,
    hasScheduledPublish: hasScheduledPublishFromProps,
    initialData,
    initialState,
    isLocked: isLockedFromProps,
    lastUpdateTime: lastUpdateTimeFromProps,
    mostRecentVersionIsAutosaved: mostRecentVersionIsAutosavedFromProps,
    unpublishedVersionCount: unpublishedVersionCountFromProps,
    versionCount: versionCountFromProps,
  } = props

  const [docPermissions, setDocPermissions] = useControllableState(docPermissionsFromProps)

  const [hasSavePermission, setHasSavePermission] = useControllableState(hasSavePermissionFromProps)

  const [hasPublishPermission, setHasPublishPermission] = useControllableState(
    hasPublishPermissionFromProps,
  )

  const { permissions } = useAuth()

  const {
    config: {
      admin: { dateFormat },
      collections,
      routes: { api },
    },
    getEntityConfig,
  } = useConfig()

  const collectionConfig = getEntityConfig({ collectionSlug })
  const globalConfig = getEntityConfig({ globalSlug })

  // Check if the locked-documents collection exists in the config
  const hasLockedDocumentsCollection = collections.some(
    (collection) => collection.slug === 'payload-locked-documents',
  )

  const abortControllerRef = useRef(new AbortController())
  const docConfig = collectionConfig || globalConfig

  const { i18n } = useTranslation()

  const { uploadEdits } = useUploadEdits()

  const [mostRecentVersionIsAutosaved, setMostRecentVersionIsAutosaved] = useState(
    mostRecentVersionIsAutosavedFromProps,
  )

  const [versionCount, setVersionCount] = useState(versionCountFromProps)

  const [hasPublishedDoc, setHasPublishedDoc] = useState(hasPublishedDocFromProps)

  const [unpublishedVersionCount, setUnpublishedVersionCount] = useState(
    unpublishedVersionCountFromProps,
  )

  const [hasScheduledPublish, setHasScheduledPublish] = useState(
    Boolean(hasScheduledPublishFromProps),
  )

  const [documentIsLocked, setDocumentIsLocked] = useControllableState<boolean | undefined>(
    isLockedFromProps,
  )

  const [currentEditor, setCurrentEditor] = useControllableState<null | User>(
    currentEditorFromProps,
  )
  const [lastUpdateTime, setLastUpdateTime] = useControllableState<number>(lastUpdateTimeFromProps)
  const [isStale, setIsStale] = useState(false)
  const [frontendURL, setFrontendURL] = useControllableState(frontendURLFromProps ?? null)

  const [data, setData] = useControllableState(initialData)

  const [uploadStatus, setUploadStatus] = useControllableState<'failed' | 'idle' | 'uploading'>(
    'idle',
  )
  const [uploadProgress, setUploadProgress] = useState<SaveUploadProgress | undefined>(undefined)

  const documentLockState = useRef<{
    hasShownLockedModal: boolean
    isLocked: boolean
    user: number | string | User
  } | null>({
    hasShownLockedModal: false,
    isLocked: false,
    user: null,
  })

  const updateUploadStatus = useCallback(
    (status: 'failed' | 'idle' | 'uploading') => {
      setUploadStatus(status)
    },
    [setUploadStatus],
  )

  const { getPreference, setPreference } = usePreferences()
  const currentLocale = useLocale()
  const locale = currentLocale?.code
  const branch = useBranchParam()
  const { localeIsLoading } = useLocaleLoading()

  const isInitializing = useMemo(
    () => initialState === undefined || initialData === undefined || localeIsLoading,
    [initialData, initialState, localeIsLoading],
  )

  let slug: string
  let pluralType: 'collections' | 'globals'
  let preferencesKey: string

  if (globalSlug) {
    slug = globalSlug
    pluralType = 'globals'
    preferencesKey = `global-${slug}`
  }

  if (collectionSlug) {
    slug = collectionSlug
    pluralType = 'collections'

    if (id) {
      preferencesKey = `collection-${slug}-${id}`
    }
  }

  const unlockDocument = useCallback(
    async (docID: number | string, slug: string) => {
      // Check if the locked-documents collection exists before making API calls
      if (!hasLockedDocumentsCollection) {
        return
      }

      try {
        const isGlobal = slug === globalSlug

        const request = await requests.get(
          formatAdminURL({ apiRoute: api, path: '/payload-locked-documents' }),
          {
            credentials: 'include',
            params: isGlobal
              ? {
                  'where[globalSlug][equals]': slug,
                }
              : {
                  'where[document.relationTo][equals]': slug,
                  'where[document.value][equals]': docID,
                },
          },
        )

        const { docs } = await request.json()

        if (docs?.length > 0) {
          const lockID = docs[0].id
          await requests.delete(
            formatAdminURL({
              apiRoute: api,
              path: `/payload-locked-documents/${lockID}`,
            }),
            {
              credentials: 'include',
              headers: {
                'Content-Type': 'application/json',
              },
            },
          )
          setDocumentIsLocked(false)
        }
      } catch (error) {
        // eslint-disable-next-line no-console
        console.error('Failed to unlock the document', error)
      }
    },
    [api, globalSlug, setDocumentIsLocked, hasLockedDocumentsCollection],
  )

  const updateDocumentEditor = useCallback(
    async (docID: number | string, slug: string, user: number | string | User) => {
      // Check if the locked-documents collection exists before making API calls
      if (!hasLockedDocumentsCollection) {
        return
      }

      try {
        const isGlobal = slug === globalSlug

        // Check if the document is already locked
        const request = await requests.get(
          formatAdminURL({ apiRoute: api, path: '/payload-locked-documents' }),
          {
            credentials: 'include',
            params: isGlobal
              ? {
                  'where[globalSlug][equals]': slug,
                }
              : {
                  'where[document.relationTo][equals]': slug,
                  'where[document.value][equals]': docID,
                },
          },
        )

        const { docs } = await request.json()

        if (docs?.length > 0) {
          const lockID = docs[0].id

          const userData =
            typeof user === 'object'
              ? { relationTo: user.collection, value: user.id }
              : { relationTo: 'users', value: user }

          // Send a patch request to update the _lastEdited info
          await requests.patch(
            formatAdminURL({
              apiRoute: api,
              path: `/payload-locked-documents/${lockID}`,
            }),
            {
              body: JSON.stringify({
                user: userData,
              }),
              credentials: 'include',
              headers: {
                'Content-Type': 'application/json',
              },
            },
          )
        }
      } catch (error) {
        // eslint-disable-next-line no-console
        console.error('Failed to update the document editor', error)
      }
    },
    [api, globalSlug, hasLockedDocumentsCollection],
  )

  const getDocPermissions = useGetDocPermissions({
    id: id as string,
    api,
    branch,
    collectionSlug,
    globalSlug,
    i18n,
    locale,
    permissions,
    setDocPermissions,
    setHasPublishPermission,
    setHasSavePermission,
  })

  const getDocPreferences = useCallback(() => {
    return preferencesKey
      ? getPreference<DocumentPreferences>(preferencesKey)
      : Promise.resolve({ fields: {} })
  }, [getPreference, preferencesKey])

  const setDocFieldPreferences = useCallback<DocumentInfoContext['setDocFieldPreferences']>(
    async (path, fieldPreferences) => {
      const allPreferences = await getDocPreferences()

      if (preferencesKey) {
        try {
          await setPreference(preferencesKey, {
            ...allPreferences,
            fields: {
              ...(allPreferences?.fields || {}),
              [path]: {
                ...allPreferences?.fields?.[path],
                ...fieldPreferences,
              },
            },
          })
        } catch (e) {
          console.error(e) // eslint-disable-line no-console
        }
      }
    },
    [setPreference, preferencesKey, getDocPreferences],
  )

  const incrementVersionCount = useCallback(() => {
    const newCount = versionCount + 1
    if (collectionConfig && collectionConfig.versions) {
      if (collectionConfig.versions.maxPerDoc > 0) {
        setVersionCount(Math.min(newCount, collectionConfig.versions.maxPerDoc))
      } else {
        setVersionCount(newCount)
      }
    } else if (globalConfig && globalConfig.versions) {
      if (globalConfig.versions.max > 0) {
        setVersionCount(Math.min(newCount, globalConfig.versions.max))
      } else {
        setVersionCount(newCount)
      }
    }
  }, [collectionConfig, globalConfig, versionCount])

  // clean on unmount
  useEffect(() => {
    const re1 = abortControllerRef.current

    return () => {
      if (re1) {
        try {
          re1.abort()
        } catch (_err) {
          // swallow error
        }
      }
    }
  }, [])

  const action: string = React.useMemo(() => {
    const docPath = `${pluralType === 'globals' ? `/globals` : ''}/${slug}${id ? `/${id}` : ''}`

    return formatAdminURL({
      apiRoute: api,
      path: `${docPath}${qs.stringify(
        {
          branch,
          depth: 0,
          'fallback-locale': 'null',
          locale,
          uploadEdits: uploadEdits || undefined,
        },
        {
          addQueryPrefix: true,
        },
      )}` as `/${string}`,
    })
  }, [api, branch, locale, pluralType, id, slug, uploadEdits])

  const value: DocumentInfoContext = {
    ...props,
    action,
    currentEditor,
    data,
    docConfig,
    docPermissions,
    documentIsLocked,
    documentLockState,
    frontendURL,
    getDocPermissions,
    getDocPreferences,
    hasPublishedDoc,
    hasPublishPermission,
    hasSavePermission,
    hasScheduledPublish,
    incrementVersionCount,
    initialData,
    initialState,
    isInitializing,
    isStale,
    lastUpdateTime,
    mostRecentVersionIsAutosaved,
    preferencesKey,
    setCurrentEditor,
    setData,
    setDocFieldPreferences,
    setDocumentIsLocked,
    setFrontendURL,
    setHasPublishedDoc,
    setHasScheduledPublish,
    setIsStale,
    setLastUpdateTime,
    setMostRecentVersionIsAutosaved,
    setUnpublishedVersionCount,
    setUploadProgress,
    setUploadStatus: updateUploadStatus,
    unlockDocument,
    unpublishedVersionCount,
    updateDocumentEditor,
    uploadProgress,
    uploadStatus: uploadProgress?.status === 'uploading' ? 'uploading' : uploadStatus,
    versionCount,
  }

  return (
    <Context value={value}>
      <DocumentTitleProvider>{children}</DocumentTitleProvider>
    </Context>
  )
}

export const DocumentInfoProvider: React.FC<
  {
    readonly children: React.ReactNode
  } & DocumentInfoProps
> = (props) => {
  return (
    <UploadEditsProvider>
      <DocumentInfo {...props} />
    </UploadEditsProvider>
  )
}
