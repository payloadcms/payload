'use client'

import type {
  CollectionSlug,
  Data,
  DocumentSlots,
  FormState,
  JsonObject,
  SanitizedDocumentPermissions,
  UploadEdits,
} from 'payload'

import { useModal } from '@faceless-ui/modal'
import { getTranslation } from '@payloadcms/translations'
import { formatAdminURL, parseErrorResponse } from 'payload/shared'
import * as qs from 'qs-esm'
import React from 'react'
import { toast } from 'sonner'
import { v4 as uuidv4 } from 'uuid'

import type { SaveUploadProgress } from '../../../providers/DocumentInfo/types.js'
import type { State } from './reducer.js'

import { fieldReducer } from '../../../forms/Form/fieldReducer.js'
import { trackSaveUploadProgress } from '../../../forms/Form/trackSaveUploadProgress.js'
import { useEffectEvent } from '../../../hooks/useEffectEvent.js'
import { useAuth } from '../../../providers/Auth/index.js'
import { useConfig } from '../../../providers/Config/index.js'
import { useLocale } from '../../../providers/Locale/index.js'
import { useServerFunctions } from '../../../providers/ServerFunctions/index.js'
import { useTranslation } from '../../../providers/Translation/index.js'
import { useUploadHandlers } from '../../../providers/UploadHandlers/index.js'
import {
  createProgressToast,
  getUploadProgressMessage,
} from '../../../providers/UploadSessions/browser.js'
import { hasSavePermission as getHasSavePermission } from '../../../utilities/hasSavePermission.js'
import { isFileTypeAccepted } from '../../../utilities/isFileTypeAccepted.js'
import { isSameOriginURL, uploadRequest } from '../../../utilities/uploadRequest.js'
import { useLoadingOverlay } from '../../LoadingOverlay/index.js'
import { FieldErrorsToast } from '../../Toasts/fieldErrors.js'
import { useBulkUpload } from '../index.js'
import { createFormData } from './createFormData.js'
import { formsManagementReducer } from './reducer.js'

/** Where a file stands in the bulk save that is running. The file being sent has none. */
export type BulkUploadFileStatus = 'failed' | 'saved' | 'waiting'

type FormsManagerContext = {
  readonly activeIndex: State['activeIndex']
  readonly addFiles: (filelist: FileList) => Promise<boolean>
  readonly bulkUpdateForm: (
    updatedFields: Record<string, unknown>,
    afterStateUpdate?: () => void,
  ) => Promise<void>
  readonly changeCollectionSlug: (slug: string) => void
  readonly collectionSlug: string
  readonly docPermissions?: SanitizedDocumentPermissions
  readonly documentSlots: DocumentSlots
  /** The status of each file in the bulk save that is running, by form ID. */
  readonly fileStatuses: Record<string, BulkUploadFileStatus>
  readonly forms: State['forms']
  getFormDataRef: React.RefObject<() => Data>
  readonly hasPublishPermission: boolean
  readonly hasSavePermission: boolean
  readonly hasSubmitted: boolean
  readonly isInitializing: boolean
  /** Whether a bulk save is uploading its files. */
  readonly isUploading: boolean
  readonly removeFile: (index: number) => void
  readonly resetUploadEdits?: () => void
  readonly saveAllDocs: ({ overrides }?: { overrides?: Record<string, unknown> }) => Promise<void>
  readonly setActiveIndex: (index: number) => void
  readonly setFormTotalErrorCount: ({
    errorCount,
    index,
  }: {
    errorCount: number
    index: number
  }) => void
  readonly totalErrorCount?: number
  readonly updateUploadEdits: (args: UploadEdits) => void
}

const Context = React.createContext<FormsManagerContext>({
  activeIndex: 0,
  addFiles: () => Promise.resolve(false),
  bulkUpdateForm: () => null,
  changeCollectionSlug: () => null,
  collectionSlug: '',
  docPermissions: undefined,
  documentSlots: {},
  fileStatuses: {},
  forms: [],
  getFormDataRef: { current: () => ({}) },
  hasPublishPermission: false,
  hasSavePermission: false,
  hasSubmitted: false,
  isInitializing: false,
  isUploading: false,
  removeFile: () => {},
  saveAllDocs: () => Promise.resolve(),
  setActiveIndex: () => 0,
  setFormTotalErrorCount: () => {},
  totalErrorCount: 0,
  updateUploadEdits: () => {},
})

const initialState: State = {
  activeIndex: 0,
  forms: [],
  totalErrorCount: 0,
}

export type InitialForms = Array<{
  file: File
  formID?: string
  initialState?: FormState | null
}>

type FormsManagerProps = {
  readonly children: React.ReactNode
}

export function FormsManagerProvider({ children }: FormsManagerProps) {
  const { config, getEntityConfig } = useConfig()
  const {
    routes: { api },
  } = config
  const locale = useLocale()
  const code = locale?.code
  const { i18n, t } = useTranslation()

  const { getDocumentSlots, getFormState } = useServerFunctions()
  const { getUploadHandler } = useUploadHandlers()

  const [documentSlots, setDocumentSlots] = React.useState<DocumentSlots>({})
  const [hasSubmitted, setHasSubmitted] = React.useState(false)
  const [hasPublishPermission, setHasPublishPermission] = React.useState(false)
  const [hasInitializedState, setHasInitializedState] = React.useState(false)
  const [isInitializing, setIsInitializing] = React.useState(false)
  const [state, dispatch] = React.useReducer(formsManagementReducer, initialState)
  const { activeIndex, forms, totalErrorCount } = state

  const formsRef = React.useRef(forms)
  formsRef.current = forms

  const { toggleLoadingOverlay } = useLoadingOverlay()
  const { closeModal } = useModal()
  const {
    collectionSlug,
    initialFiles,
    initialForms,
    modalSlug: drawerSlug,
    onSuccess,
    parentID,
    selectableCollections,
    setCollectionSlug,
    setInitialFiles,
    setInitialForms,
    setSuccessfullyUploaded,
    setUploadProgress,
  } = useBulkUpload()

  const collectionConfig = getEntityConfig({ collectionSlug })
  const folderFieldName = collectionConfig?.hierarchy
    ? collectionConfig.hierarchy.parentFieldName
    : undefined

  // Bulk Upload only creates documents, so it uses the collection permissions that are already
  // loaded, like the create view does. They must be ready before the first form state request,
  // because the server fixes the `readOnly` prop of server-rendered fields (e.g. tag fields) there.
  const { permissions } = useAuth()
  const docPermissions = permissions?.collections?.[collectionSlug]
  const hasSavePermission = getHasSavePermission({
    collectionSlug,
    docPermissions,
    isEditing: false,
  })

  const [isUploading, setIsUploading] = React.useState(false)
  const [fileStatuses, setFileStatuses] = React.useState<Record<string, BulkUploadFileStatus>>({})
  // Read before React renders `isUploading`, so a second Save cannot start another batch.
  const isUploadingRef = React.useRef(false)
  // The control that started the batch, focused again once its disabled state ends.
  const focusBeforeUploadRef = React.useRef<HTMLElement | null>(null)

  React.useEffect(() => {
    if (isUploading) {
      return
    }

    const previousFocus = focusBeforeUploadRef.current

    focusBeforeUploadRef.current = null

    if (
      previousFocus?.isConnected &&
      document.activeElement === document.body &&
      !previousFocus.matches(':disabled')
    ) {
      previousFocus.focus({ preventScroll: true })
    }
  }, [isUploading])

  const hasInitializedWithFiles = React.useRef(false)
  const initialStateRef = React.useRef<FormState>(null)
  const initializedStateCollectionSlugRef = React.useRef<string | undefined>(undefined)
  const currentCollectionSlugRef = React.useRef(collectionSlug)
  currentCollectionSlugRef.current = collectionSlug
  const getFormDataRef = React.useRef<() => Data>(() => ({}))
  const pendingCollectionChangeRef = React.useRef<{
    forms: State['forms']
    slug: string
  }>(null)
  const collectionFormsCacheRef = React.useRef<Record<string, State['forms']>>({})

  const changeCollectionSlug = React.useCallback<FormsManagerContext['changeCollectionSlug']>(
    (slug) => {
      if (slug === collectionSlug || isInitializing || !selectableCollections?.includes(slug)) {
        return
      }

      const mimeTypes = getEntityConfig({ collectionSlug: slug })?.upload?.mimeTypes
      if (
        forms.some(({ formState }) => {
          const file = formState?.file?.value
          return file instanceof File && !isFileTypeAccepted({ file, mimeTypes })
        })
      ) {
        toast.error(t('error:invalidFileType'))
        return
      }

      const activeFormState = getFormDataRef.current()
      const currentForms = forms.map((form, index) =>
        index === activeIndex ? { ...form, formState: activeFormState } : form,
      )
      collectionFormsCacheRef.current[collectionSlug] = currentForms
      pendingCollectionChangeRef.current = {
        slug,
        forms: currentForms,
      }
      setIsInitializing(true)
      setHasInitializedState(false)
      setHasPublishPermission(false)
      setCollectionSlug(slug)
    },
    [
      activeIndex,
      collectionSlug,
      forms,
      getEntityConfig,
      isInitializing,
      selectableCollections,
      setCollectionSlug,
      t,
    ],
  )

  const actionURL = formatAdminURL({
    apiRoute: api,
    path: `/${collectionSlug}`,
  })

  // Publish access can depend on the document data, so the server checks it with
  // `_status: 'published'`. It only controls the publish button, so nothing waits for it.
  React.useEffect(() => {
    if (!collectionSlug) {
      return
    }

    let isCurrentRequest = true
    const docAccessPath: `/${string}/access?${string}` = `/${collectionSlug}/access?${qs.stringify({ locale: code || undefined })}`

    fetch(formatAdminURL({ apiRoute: api, path: docAccessPath }), {
      body: JSON.stringify({
        _status: 'published',
      }),
      credentials: 'include',
      headers: {
        'Accept-Language': i18n.language,
        'Content-Type': 'application/json',
      },
      method: 'POST',
    })
      .then((res) => res.json())
      .then((publishedAccessJSON) => {
        if (isCurrentRequest) {
          setHasPublishPermission(Boolean(publishedAccessJSON?.update))
        }
      })
      .catch(() => {
        if (isCurrentRequest) {
          setHasPublishPermission(false)
        }
      })

    return () => {
      isCurrentRequest = false
    }
  }, [api, code, collectionSlug, i18n.language])

  const initializeSharedFormState = React.useCallback(
    async (abortController?: AbortController) => {
      if (abortController?.signal) {
        abortController.abort('aborting previous fetch for initial form state without files')
      }

      // FETCH AND SET THE DOCUMENT SLOTS HERE!
      const documentSlots = await getDocumentSlots({ collectionSlug })

      try {
        const { state: formStateWithoutFiles } = await getFormState({
          collectionSlug,
          docPermissions,
          docPreferences: { fields: {} },
          locale: code,
          operation: 'create',
          renderAllFields: true,
          schemaPath: collectionSlug,
          skipValidation: true,
        })

        if (folderFieldName && formStateWithoutFiles?.[folderFieldName]) {
          formStateWithoutFiles[folderFieldName] = {
            ...formStateWithoutFiles[folderFieldName],
            customComponents: {
              ...formStateWithoutFiles[folderFieldName].customComponents,
              Field: undefined,
            },
          }
        }

        if (currentCollectionSlugRef.current !== collectionSlug) {
          return null
        }

        setDocumentSlots(documentSlots)
        initialStateRef.current = formStateWithoutFiles
        initializedStateCollectionSlugRef.current = collectionSlug
        setHasInitializedState(true)
        return formStateWithoutFiles
      } catch (_err) {
        // swallow error
        return null
      }
    },
    [getDocumentSlots, collectionSlug, getFormState, docPermissions, code, folderFieldName],
  )

  const setActiveIndex: FormsManagerContext['setActiveIndex'] = React.useCallback(
    (index: number) => {
      const currentFormsData = getFormDataRef.current()

      dispatch({
        type: 'REPLACE',
        state: {
          activeIndex: index,
          forms: forms.map((form, i) => {
            if (i === activeIndex) {
              return {
                errorCount: form.errorCount,
                formID: form.formID,
                formState: currentFormsData,
                uploadEdits: form.uploadEdits,
              }
            }
            return form
          }),
        },
      })
    },
    [forms, activeIndex],
  )

  const applyFolderToState = React.useCallback(
    (baseState: FormState | null): FormState | null => {
      if (parentID && folderFieldName && baseState?.[folderFieldName]) {
        return {
          ...baseState,
          [folderFieldName]: {
            ...baseState[folderFieldName],
            initialValue: parentID,
            value: parentID,
          },
        }
      }
      return baseState
    },
    [parentID, folderFieldName],
  )

  const addFiles = React.useCallback(
    async (files: FileList) => {
      const mimeTypes = getEntityConfig({ collectionSlug })?.upload?.mimeTypes
      const acceptedFiles = Array.from(files).filter((file) =>
        isFileTypeAccepted({ file, mimeTypes }),
      )
      if (acceptedFiles.length !== files.length) {
        toast.error(t('error:invalidFileType'))
      }
      if (!acceptedFiles.length) {
        return false
      }

      if (forms.length) {
        // save the state of the current form before adding new files
        dispatch({
          type: 'UPDATE_FORM',
          errorCount: forms[activeIndex].errorCount,
          formState: getFormDataRef.current(),
          index: activeIndex,
        })
      }

      toggleLoadingOverlay({ isLoading: true, key: 'addingDocs' })
      let initialFormState = initialStateRef.current
      if (initializedStateCollectionSlugRef.current !== collectionSlug) {
        initialFormState = await initializeSharedFormState()
      }
      if (currentCollectionSlugRef.current !== collectionSlug || !initialFormState) {
        toggleLoadingOverlay({ isLoading: false, key: 'addingDocs' })
        return false
      }
      dispatch({
        type: 'ADD_FORMS',
        forms: acceptedFiles.map((file) => ({
          file,
          initialState: applyFolderToState(initialFormState),
        })),
      })
      toggleLoadingOverlay({ isLoading: false, key: 'addingDocs' })
      return true
    },
    [
      initializeSharedFormState,
      collectionSlug,
      toggleLoadingOverlay,
      activeIndex,
      forms,
      applyFolderToState,
      getEntityConfig,
      t,
    ],
  )

  const addFilesEffectEvent = useEffectEvent(addFiles)

  const addInitialForms = useEffectEvent(async (initialForms: InitialForms) => {
    toggleLoadingOverlay({ isLoading: true, key: 'addingDocs' })

    let initialFormState = initialStateRef.current
    if (initializedStateCollectionSlugRef.current !== collectionSlug) {
      initialFormState = await initializeSharedFormState()
    }
    if (currentCollectionSlugRef.current !== collectionSlug || !initialFormState) {
      toggleLoadingOverlay({ isLoading: false, key: 'addingDocs' })
      return
    }

    dispatch({
      type: 'ADD_FORMS',
      forms: initialForms.map((form) => ({
        ...form,
        initialState: applyFolderToState(form?.initialState || initialFormState),
      })),
    })

    toggleLoadingOverlay({ isLoading: false, key: 'addingDocs' })
  })

  const removeFile: FormsManagerContext['removeFile'] = React.useCallback((index) => {
    dispatch({ type: 'REMOVE_FORM', index })
  }, [])

  const setFormTotalErrorCount: FormsManagerContext['setFormTotalErrorCount'] = React.useCallback(
    ({ errorCount, index }) => {
      dispatch({
        type: 'UPDATE_ERROR_COUNT',
        count: errorCount,
        index,
      })
    },
    [],
  )

  const saveAllDocs: FormsManagerContext['saveAllDocs'] = React.useCallback(
    async ({ overrides } = {}) => {
      if (isUploadingRef.current) {
        return
      }

      isUploadingRef.current = true
      focusBeforeUploadRef.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : null

      const currentFormsData = getFormDataRef.current()
      const currentForms = [...forms]
      currentForms[activeIndex] = {
        errorCount: currentForms[activeIndex].errorCount,
        formID: currentForms[activeIndex].formID,
        formState: currentFormsData,
        uploadEdits: currentForms[activeIndex].uploadEdits,
      }
      const activeFormID = currentForms[activeIndex]?.formID
      const newDocs: Array<{
        collectionSlug: CollectionSlug
        doc: JsonObject
        /**
         * ID of the form that created this document
         */
        formID: string
      }> = []

      setIsUploading(true)
      setFileStatuses(Object.fromEntries(currentForms.map(({ formID }) => [formID, 'waiting'])))

      const total = currentForms.length
      // One toast for the whole batch, updated as files are sent.
      const batchToastID = `bulk-upload-${uuidv4()}`
      const batchToast = createProgressToast({ id: batchToastID })
      let completed = 0

      for (let i = 0; i < currentForms.length; i++) {
        let wasSuccessful = false
        let fileUpload: ReturnType<typeof trackSaveUploadProgress> | undefined

        try {
          const form = currentForms[i]
          const fileValue = form.formState?.file?.value
          const fileName = fileValue instanceof File ? fileValue.name : ''
          const position = t('upload:bulkUploadPosition', { current: i + 1, total })
          const showCurrent = (progress: SaveUploadProgress) =>
            setUploadProgress({
              completed,
              current: { ...progress, fileName, formID: form.formID, index: i + 1 },
              total,
            })

          batchToast.show({
            message: `${position} · ${getUploadProgressMessage({ fileName, t }).message}`,
          })

          // A form without a file gets a tracker too, so `finally` reports its outcome like any other.
          fileUpload = trackSaveUploadProgress({
            fileName,
            formatMessage: (message) => `${position} · ${message}`,
            onChange: showCurrent,
            progressToast: batchToast,
            t,
            totalBytes: fileValue instanceof File ? fileValue.size : 0,
          })

          const actionURLWithParams = `${actionURL}${qs.stringify(
            {
              locale: code,
              uploadEdits: form?.uploadEdits || undefined,
            },
            {
              addQueryPrefix: true,
            },
          )}`

          const body = await createFormData(
            form.formState,
            overrides,
            getUploadHandler({ collectionSlug }),
            config.collections.find(({ slug }) => slug === collectionSlug)?.upload
              ?.allowRestrictedFileTypes,
            fileUpload?.report,
          )

          // A file still in the body is sent with this request, which reports its progress.
          const req =
            body.get('file') instanceof Blob && isSameOriginURL({ url: actionURLWithParams })
              ? await uploadRequest({
                  body,
                  method: 'POST',
                  onProgress: fileUpload?.report,
                  url: actionURLWithParams,
                  withCredentials: true,
                })
              : await fetch(actionURLWithParams, {
                  body,
                  credentials: 'include',
                  method: 'POST',
                })

          const json = await req.json()

          wasSuccessful = Boolean(req.status === 201 && json?.doc)

          if (wasSuccessful) {
            completed += 1
            newDocs.push({
              collectionSlug,
              doc: json.doc,
              formID: form.formID,
            })
          }

          const { fieldErrors, nonFieldErrors } = parseErrorResponse({ body: json })

          const missingFile = !fileValue && req.status === 400
          const exceedsLimit = fileValue && req.status === 413
          const missingFilename =
            fileValue &&
            typeof fileValue === 'object' &&
            'name' in fileValue &&
            (!fileValue.name || fileValue.name === '')

          if (missingFile || exceedsLimit || missingFilename) {
            currentForms[i].formState.file.valid = false

            // Need to get the field state to extract count since field errors
            // are not returned when file is missing or exceeds limit
            const { state: newState } = await getFormState({
              collectionSlug,
              docPermissions,
              docPreferences: null,
              formState: currentForms[i].formState,
              operation: 'update',
              schemaPath: collectionSlug,
            })

            if (newState) {
              currentForms[i] = {
                errorCount: Object.values(newState).reduce(
                  (acc, value) => (value?.valid === false ? acc + 1 : acc),
                  0,
                ),
                formID: currentForms[i].formID,
                formState: newState,
              }
            }

            toast.error(nonFieldErrors[0]?.message)
          } else {
            let errorCount = fieldErrors.length

            // Fall back to non-field errors when no field errors are present
            // (e.g., APIError thrown from a hook).
            if (!wasSuccessful && errorCount === 0) {
              errorCount = nonFieldErrors.length || 1
            }

            currentForms[i] = {
              errorCount,
              formID: currentForms[i].formID,
              formState: fieldReducer(currentForms[i].formState, {
                type: 'ADD_SERVER_ERRORS',
                errors: fieldErrors,
              }),
            }

            // Mimic forms/Form/index.tsx.
            if (!wasSuccessful) {
              nonFieldErrors.forEach((err) => {
                toast.error(<FieldErrorsToast errorMessage={err.message || t('error:unknown')} />)
              })
            }
          }
        } catch (err) {
          // A failure in the browser, e.g. a network error, keeps the form for a retry like a
          // rejected save does, and the batch continues with the next file.
          if (!wasSuccessful) {
            currentForms[i] = {
              ...currentForms[i],
              errorCount: Math.max(1, currentForms[i].errorCount ?? 0),
            }

            toast.error(err instanceof Error ? err.message : t('error:unknown'))
          }
        } finally {
          fileUpload?.settle({ isSuccessful: wasSuccessful })

          const { formID } = currentForms[i]

          setFileStatuses((statuses) => ({
            ...statuses,
            [formID]: wasSuccessful ? 'saved' : 'failed',
          }))
        }
      }

      setHasSubmitted(true)
      setIsUploading(false)
      setFileStatuses({})
      isUploadingRef.current = false

      const remainingForms = []

      currentForms.forEach(({ errorCount }, i) => {
        if (errorCount) {
          remainingForms.push(currentForms[i])
        }
      })

      const successCount = Math.max(0, currentForms.length - remainingForms.length)
      const errorCount = currentForms.length - successCount
      const getLabel = ({ count }: { count: number }) =>
        getTranslation(
          count === 1 ? collectionConfig?.labels?.singular : collectionConfig?.labels?.plural,
          i18n,
        )
      const resultToastID = batchToast.id

      if (errorCount === 0) {
        toast.success(
          t('upload:bulkUploadSucceeded', {
            count: successCount,
            label: getLabel({ count: successCount }),
          }),
          { id: resultToastID },
        )
      } else if (successCount === 0) {
        toast.error(
          t('upload:bulkUploadFailed', {
            count: errorCount,
            label: getLabel({ count: errorCount }),
          }),
          { id: resultToastID },
        )
      } else {
        // The label counts `total`, which is at least 2 when some files failed and some did not.
        toast.warning(
          t('upload:bulkUploadPartiallySucceeded', {
            count: successCount,
            label: getLabel({ count: total }),
            total,
          }),
          { id: resultToastID },
        )
      }

      if (successCount) {
        setSuccessfullyUploaded(true)

        if (typeof onSuccess === 'function') {
          onSuccess(newDocs, errorCount)
        }
      }

      if (!errorCount) {
        closeModal(drawerSlug)
      }

      dispatch({
        type: 'REPLACE',
        state: {
          activeIndex: remainingForms.reduce((acc, { formID }, i) => {
            if (formID === activeFormID) {
              return i
            }
            return acc
          }, 0),
          forms: remainingForms,
          totalErrorCount: remainingForms.reduce((acc, { errorCount }) => acc + errorCount, 0),
        },
      })

      if (remainingForms.length === 0) {
        setInitialFiles(undefined)
        setInitialForms(undefined)
      }
    },
    [
      forms,
      activeIndex,
      t,
      actionURL,
      code,
      collectionSlug,
      config.collections,
      getUploadHandler,
      getFormState,
      docPermissions,
      setSuccessfullyUploaded,
      setUploadProgress,
      collectionConfig,
      i18n,
      onSuccess,
      closeModal,
      drawerSlug,
      setInitialFiles,
      setInitialForms,
    ],
  )

  const bulkUpdateForm = React.useCallback(
    async (updatedFields: Record<string, unknown>, afterStateUpdate?: () => void) => {
      for (let i = 0; i < forms.length; i++) {
        Object.entries(updatedFields).forEach(([path, value]) => {
          if (forms[i].formState[path]) {
            forms[i].formState[path].value = value

            dispatch({
              type: 'UPDATE_FORM',
              errorCount: forms[i].errorCount,
              formState: forms[i].formState,
              index: i,
            })
          }
        })

        if (typeof afterStateUpdate === 'function') {
          afterStateUpdate()
        }

        if (hasSubmitted) {
          const { state } = await getFormState({
            collectionSlug,
            docPermissions,
            docPreferences: null,
            formState: forms[i].formState,
            operation: 'create',
            schemaPath: collectionSlug,
          })

          const newFormErrorCount = Object.values(state).reduce(
            (acc, value) => (value?.valid === false ? acc + 1 : acc),
            0,
          )

          dispatch({
            type: 'UPDATE_FORM',
            errorCount: newFormErrorCount,
            formState: state,
            index: i,
          })
        }
      }
    },
    [collectionSlug, docPermissions, forms, getFormState, hasSubmitted],
  )

  const updateUploadEdits = React.useCallback<FormsManagerContext['updateUploadEdits']>(
    (uploadEdits) => {
      dispatch({
        type: 'UPDATE_FORM',
        errorCount: forms[activeIndex].errorCount,
        formState: forms[activeIndex].formState,
        index: activeIndex,
        uploadEdits,
      })
    },
    [activeIndex, forms],
  )

  const resetUploadEdits = React.useCallback<FormsManagerContext['resetUploadEdits']>(() => {
    dispatch({
      type: 'REPLACE',
      state: {
        forms: forms.map((form) => ({
          ...form,
          uploadEdits: {},
        })),
      },
    })
  }, [forms])

  React.useEffect(() => {
    if (!collectionSlug) {
      return
    }
    if (initializedStateCollectionSlugRef.current !== collectionSlug) {
      void initializeSharedFormState()
    }

    if (initialFiles || initialForms) {
      if (initializedStateCollectionSlugRef.current !== collectionSlug) {
        setIsInitializing(true)
      } else {
        setIsInitializing(false)
      }
    }

    if (
      hasInitializedState &&
      initializedStateCollectionSlugRef.current === collectionSlug &&
      pendingCollectionChangeRef.current?.slug === collectionSlug
    ) {
      const previousForms = pendingCollectionChangeRef.current.forms
      const nextTemplate = applyFolderToState(initialStateRef.current)
      const cachedForms = collectionFormsCacheRef.current[collectionSlug]
      dispatch({
        type: 'REPLACE',
        state: {
          forms: previousForms.map((form) => {
            const formState: FormState = {}
            const cachedForm = cachedForms?.find(({ formID }) => formID === form.formID)
            for (const [path, field] of Object.entries(nextTemplate)) {
              const previousField =
                path === folderFieldName && parentID
                  ? undefined
                  : (cachedForm?.formState[path] ?? form.formState[path])
              formState[path] = previousField
                ? { ...field, initialValue: previousField.value, value: previousField.value }
                : field
            }
            formState.file = form.formState.file
            return { ...form, errorCount: 0, formState, uploadEdits: {} }
          }),
          totalErrorCount: 0,
        },
      })
      pendingCollectionChangeRef.current = null
      setHasSubmitted(false)
      setIsInitializing(false)
    }

    if (
      hasInitializedState &&
      initializedStateCollectionSlugRef.current === collectionSlug &&
      (initialForms?.length || initialFiles?.length) &&
      !hasInitializedWithFiles.current
    ) {
      if (initialForms?.length) {
        void addInitialForms(initialForms)
      }
      if (initialFiles?.length) {
        void addFilesEffectEvent(initialFiles)
      }
      hasInitializedWithFiles.current = true
    }
    return
  }, [
    initialFiles,
    initializeSharedFormState,
    collectionSlug,
    hasInitializedState,
    initialForms,
    applyFolderToState,
  ])

  return (
    <Context
      value={{
        activeIndex: state.activeIndex,
        addFiles,
        bulkUpdateForm,
        changeCollectionSlug,
        collectionSlug,
        docPermissions,
        documentSlots,
        fileStatuses,
        forms,
        getFormDataRef,
        hasPublishPermission,
        hasSavePermission,
        hasSubmitted,
        isInitializing,
        isUploading,
        removeFile,
        resetUploadEdits,
        saveAllDocs,
        setActiveIndex,
        setFormTotalErrorCount,
        totalErrorCount,
        updateUploadEdits,
      }}
    >
      {children}
    </Context>
  )
}

export function useFormsManager() {
  return React.use(Context)
}
