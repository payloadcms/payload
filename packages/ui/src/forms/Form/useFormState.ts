'use client'

import type {
  BuildFormStateArgs,
  Data,
  FormState,
  PayloadRequest,
  User,
  ValidationFieldError,
} from 'payload'
import type { Dispatch, RefObject } from 'react'

import { dequal } from 'dequal/lite'
import {
  deepCopyObjectSimpleWithoutReactComponents,
  getDataFromFormState,
  hasAutosaveEnabled,
} from 'payload/shared'
import React, { use, useCallback, useEffect, useMemo, useRef, useState } from 'react'

import type { TaskContext, UseQueueResult } from '../../hooks/useQueue.js'
import type { BuildFormStateSuccessResult } from '../../utilities/buildFormState.js'
import type { FieldAction, Context as FormContextType, FormProps } from './types.js'

import { useQueue } from '../../hooks/useQueue.js'
import { useAuth } from '../../providers/Auth/index.js'
import { useConfig } from '../../providers/Config/index.js'
import { useDocumentInfo } from '../../providers/DocumentInfo/index.js'
import { LivePreviewContext } from '../../providers/LivePreview/context.js'
import { useOperation } from '../../providers/Operation/index.js'
import { useServerFunctions } from '../../providers/ServerFunctions/index.js'
import { useTranslation } from '../../providers/Translation/index.js'
import { abortAndIgnore } from '../../utilities/abortAndIgnore.js'
import { changesFormData } from './changesFormData.js'
import { useDocumentForm } from './context.js'
import { fieldReducer } from './fieldReducer.js'
import {
  getRetainedServerErrors,
  hasActiveValidationErrors,
  isFieldActive,
} from './getRetainedServerErrors.js'
import { mergeServerFormState } from './mergeServerFormState.js'
import { requestPriority } from './requestPriority.js'
import { clearRenderPathsForChangedRows } from './rowHelpers.js'

type FormStateRequestArgs = Omit<BuildFormStateArgs, 'req'>

type AfterSaveArgs = {
  /** How saved values merge with edits made during a background save. */
  acceptValues?: boolean
  isCurrent?: TaskContext['isCurrent']
  /** Keep displaying validation errors after an unvalidated background draft save. */
  preserveSubmitted?: boolean
  /** Refresh document permissions before rebuilding saved state. */
  refreshPermissions?: boolean
  /** The document returned by a successful create or update, used as the source of saved field values. */
  savedDocument?: Data
}

type ValidateArgs = {
  isCurrent?: TaskContext['isCurrent']
  /** Local commits need server validation before their onSubmit callback runs. */
  isLocalSubmission?: boolean
  skipValidation?: boolean
}

/** A completed validation result; callers can decide whether to submit without rebuilding or applying field state. */
type FormValidationResult = {
  /** Values derived from the validated fields, ready for the submission handler. */
  data: Data
  /** Whether server validation already rebuilt field state for this submission. */
  didRefreshFormState: boolean
  /** The fields already applied to the form, including errors and server-rendered components. */
  fields: FormState
  /** False when server or enabled client validation rejects a field. */
  isValid: boolean
}

export type UseFormStateResult = {
  /** Applies local field updates through the form reducer. */
  dispatchFields: Dispatch<FieldAction>
  dispatchFieldsWithoutIncrementingFormSequence: Dispatch<FieldAction>
  /** Current fields, including their values, validation errors, and rendered components. */
  formState: FormState
  getFormSequence: () => number
  /** True while the caller initializes the form or the selected schema is being rebuilt. */
  isInitializing: boolean
  /** Whether the form has unsaved field changes. */
  isModified: boolean
  /** Whether the current fields pass validation. */
  isValid: boolean
  /** Baseline used to distinguish local edits from applied server state. */
  prevFormStateRef: RefObject<FormState>
  /** Queues a server refresh after field edits or changes to the selected fields. */
  queueFormStateRefresh: (args?: { force?: boolean }) => void
  queueTask: UseQueueResult['queueTask']
  /** Rebuilds field state within the active request using the current fields or a saved document. */
  refreshFormState: (action: FormStateAction) => Promise<FormState | undefined>
  /** Rebuilds field state from new data and clears the modified flag. */
  resetFormState: (data: unknown) => Promise<void>
  resetQueue: UseQueueResult['resetQueue']
  setIsValid: FormContextType['setIsValid']
  setModified: FormContextType['setModified']
  setModifiedWithoutTracking: FormContextType['setModified']
  submissionErrorsRef: RefObject<
    | {
        fields: FormState
        isCurrent: () => boolean
        /** Preserve submit-only errors after an unvalidated background save. */
        persistAfterAutosave?: boolean
        serverErrors?: ValidationFieldError[]
      }
    | undefined
  >
  /** Checks the form before submission and returns its fields, data, and whether it's valid. */
  validateForm: (args?: ValidateArgs) => Promise<FormValidationResult>
}

type FormStateAction = { isCurrent?: TaskContext['isCurrent'] } & (
  | { data: unknown; type: 'reset' }
  | ({ type: 'afterSave' } & AfterSaveArgs)
  | { type: 'refresh' }
  | { type: 'validate' }
)

/** Mutable document bookkeeping shared by requests during this editing session. */
type DocumentSession = {
  /** Prevents repeated first-edit stale-data checks until the saved or refreshed document establishes a new baseline. */
  hasCheckedForStaleData: boolean
  /** Unix time in milliseconds of the last requested lock heartbeat; throttled to LAST_EDITED_INTERVAL_MS. */
  lastEditedAt: number
  /** Saved document's updatedAt timestamp, compared by the server with the current persisted value. */
  originalUpdatedAt?: string
}

const LAST_EDITED_INTERVAL_MS = 10_000

type Args = {
  contextRef: RefObject<FormContextType>
  /** Called with the merged form state after a refresh or local validation applies it. */
  onApplied: (formState: FormState, submitted?: boolean) => void
  onReset: () => void
  props: Pick<
    FormProps,
    | 'disableValidationOnSubmit'
    | 'initialState'
    | 'isDocumentForm'
    | 'isInitializing'
    | 'readOnly'
    | 'schemaPath'
    | 'select'
    | 'widgetSlug'
  >
  resetSequenceRef: RefObject<number>
}

/**
 * Maintains form state and provides methods to update fields, validate, refresh, and reset the form.
 * Tracks whether the form is modified, valid, or initializing.
 * Calls `getFormState` when server state needs to be refreshed.
 *
 * @example
 * const { formState, dispatchFields, queueFormStateRefresh } = useFormState(args)
 *
 * dispatchFields({ type: 'UPDATE', path: 'title', value: 'Updated title' })
 * queueFormStateRefresh() // Refresh server state after a local edit.
 */
export const useFormState = ({
  contextRef,
  onApplied,
  onReset,
  props,
  resetSequenceRef,
}: Args): UseFormStateResult => {
  const { isDocumentForm } = props

  const [formState, setFormState] = useState<FormState>(() => props.initialState || {})
  const formStateRef = useRef(formState)

  const formSequenceRef = useRef(0)
  const getFormSequence = useCallback(() => formSequenceRef.current, [])
  const requestQueueOptions = useMemo(() => ({ getSequence: getFormSequence }), [getFormSequence])
  const { queueTask, resetQueue } = useQueue(requestQueueOptions)

  const dispatchFieldsWithoutIncrementingFormSequence = useCallback<React.Dispatch<FieldAction>>(
    (action) => {
      const newState = fieldReducer(formStateRef.current, action)

      // A queued task can start before React commits the preceding task's state update.
      formStateRef.current = newState
      contextRef.current.fields = newState
      setFormState(newState)
    },
    [contextRef],
  )

  const dispatchFields = useCallback<React.Dispatch<FieldAction>>(
    (action) => {
      if (changesFormData({ action, currentState: formStateRef.current })) {
        formSequenceRef.current += 1
      }
      dispatchFieldsWithoutIncrementingFormSequence(action)
    },
    [dispatchFieldsWithoutIncrementingFormSequence, formSequenceRef],
  )

  contextRef.current.fields = formStateRef.current

  const prevFormStateRef = useRef(formState)

  const [isValid, setIsValid] = useState(true)
  const [isModified, setModifiedWithoutTracking] = useState(false)
  const setModified = useCallback(
    (isModified: boolean) => {
      if (isModified) {
        formSequenceRef.current += 1
      }
      setModifiedWithoutTracking(isModified)
    },
    [formSequenceRef],
  )
  const submissionErrorsRef = useRef<
    | {
        fields: FormState
        isCurrent: () => boolean
        /** Preserve submit-only errors after an unvalidated background save. */
        persistAfterAutosave?: boolean
        serverErrors?: ValidationFieldError[]
      }
    | undefined
  >(undefined)
  const lastRefreshSequenceRef = useRef(-1)

  const { user } = useAuth()
  const { config } = useConfig()
  const document = useDocumentInfo()
  const operation = useOperation()
  const livePreview = isDocumentForm ? use(LivePreviewContext) : null
  const { t } = useTranslation()
  const { getFormState } = useServerFunctions()
  const parentDocumentForm = useDocumentForm()

  const documentSessionRef = useRef<DocumentSession>({
    hasCheckedForStaleData: false,
    lastEditedAt: 0,
    originalUpdatedAt: document.data?.updatedAt,
  })

  useEffect(() => {
    documentSessionRef.current.lastEditedAt = Date.now()
  }, [])

  const [isInitializing, setIsInitializing] = useState(false)

  const latest = {
    config,
    document,
    getFormState,
    livePreview,
    onApplied,
    onReset,
    operation,
    parentDocumentForm,
    props,
    t,
    user,
  }

  const latestRef = useRef(latest)

  latestRef.current = latest

  const abortControllerRef = useRef<AbortController>(null)
  const resetAbortControllerRef = useRef<AbortController>(null)

  useEffect(() => {
    return () => {
      abortAndIgnore(abortControllerRef.current)
      abortAndIgnore(resetAbortControllerRef.current)
    }
  }, [])

  const refreshFormState = useCallback(
    async (action: FormStateAction) => {
      const sequence = formSequenceRef.current
      const resetSequence = resetSequenceRef.current
      const isCurrent =
        action.isCurrent ??
        (() => formSequenceRef.current === sequence && resetSequenceRef.current === resetSequence)
      const current = latestRef.current
      const isRefresh = action.type === 'refresh'
      const isReset = action.type === 'reset'
      const isValidation = action.type === 'validate'
      const savedDocument = action.type === 'afterSave' ? action.savedDocument : undefined
      const submitted =
        isValidation ||
        ((isRefresh || (action.type === 'afterSave' && action.preserveSubmitted)) &&
          Boolean(contextRef.current.submitted))

      const acceptValues = isValidation
        ? true
        : action.type === 'afterSave'
          ? action.acceptValues
          : undefined

      const { document, livePreview, props } = current

      const {
        isDocumentForm,
        readOnly,
        schemaPath: schemaPathFromProps,
        select,
        widgetSlug,
      } = props

      const schemaPath =
        schemaPathFromProps ||
        widgetSlug ||
        ((isDocumentForm || isReset) && (document.collectionSlug || document.globalSlug))

      if (!schemaPath) {
        if (isReset) {
          throw new Error(current.t('error:unspecific'))
        }

        if (isRefresh) {
          current.onApplied(contextRef.current.fields, submitted)
        }

        return
      }

      const formState = isReset
        ? undefined
        : deepCopyObjectSimpleWithoutReactComponents(contextRef.current.fields ?? {}, {
            excludeFiles: true,
          })

      const isNested =
        !widgetSlug && schemaPath !== document.collectionSlug && schemaPath !== document.globalSlug

      const data = isReset
        ? (action.data as Data)
        : isNested
          ? getDataFromFormState(formState, true)
          : savedDocument

      if (data && formState && action.type === 'afterSave' && acceptValues === true) {
        clearRenderPathsForChangedRows({ data, formState })
      }

      const args: FormStateRequestArgs = {
        id: widgetSlug ? undefined : document.id,
        collectionSlug: widgetSlug ? undefined : document.collectionSlug,
        data,
        docPermissions: widgetSlug || isNested ? { fields: true } : document.docPermissions,
        docPreferences: widgetSlug
          ? { fields: {} }
          : !document.id && !document.globalSlug && select
            ? null
            : undefined,
        documentFormState: isNested ? current.parentDocumentForm?.getFields?.() : undefined,
        formState,
        globalSlug: widgetSlug ? undefined : document.globalSlug,
        initialBlockData: isNested ? data : undefined,
        operation: current.operation,
        readOnly,
        renderAllFields: isValidation || isReset,
        schemaPath,
        select,
        skipValidation: isReset || !(submitted || isNested || widgetSlug),
        widgetSlug,
      }

      if (isDocumentForm && !isReset) {
        const session = documentSessionRef.current

        if (savedDocument) {
          session.originalUpdatedAt = savedDocument.updatedAt
          session.hasCheckedForStaleData = false
          args.returnFrontendURL = true
          args.returnLivePreviewURL =
            livePreview?.isLivePreviewEnabled && livePreview.typeofLivePreviewURL === 'function'
          args.returnPreviewURL = livePreview?.isPreviewEnabled
        } else {
          // A router refresh can supply a newer baseline for stale-data detection.
          if (
            document.data?.updatedAt &&
            document.data.updatedAt > (session.originalUpdatedAt ?? '')
          ) {
            session.originalUpdatedAt = document.data.updatedAt
            session.hasCheckedForStaleData = false
          }

          const isLockingEnabled = document.docConfig?.lockDocuments !== false
          const now = Date.now()

          args.updateLastEdited =
            isLockingEnabled && now - session.lastEditedAt >= LAST_EDITED_INTERVAL_MS

          if (args.updateLastEdited) {
            session.lastEditedAt = now
          }

          // Autosave's own writes must not be reported as changes by another editor.
          args.checkForStaleData = Boolean(
            !session.hasCheckedForStaleData &&
            session.originalUpdatedAt &&
            current.operation === 'update' &&
            !document.isTrashed &&
            !hasAutosaveEnabled(document.docConfig),
          )

          if (args.checkForStaleData) {
            session.hasCheckedForStaleData = true
          }

          args.originalUpdatedAt = args.checkForStaleData ? session.originalUpdatedAt : undefined
          args.returnLockStatus = isLockingEnabled
        }
      }

      const controllerRef = isReset ? resetAbortControllerRef : abortControllerRef
      abortAndIgnore(controllerRef.current)
      const controller = new AbortController()
      controllerRef.current = controller

      try {
        if (
          savedDocument &&
          current.props.isDocumentForm &&
          action.type === 'afterSave' &&
          action.refreshPermissions !== false
        ) {
          args.docPermissions = await current.document.getDocPermissions(savedDocument, isCurrent)
        }

        // A successful create replaces the form and loads its own initial state.
        if (savedDocument && current.operation === 'create') {
          return
        }

        if (args.docPreferences === undefined) {
          args.docPreferences = await current.document.getDocPreferences?.()
        }

        if (controller.signal.aborted || !isCurrent()) {
          if (isValidation) {
            throw new Error(current.t('error:unspecific'))
          }

          return
        }

        const response = await current.getFormState({
          ...args,
          signal: controller.signal,
        })

        if (
          controller.signal.aborted ||
          !isCurrent() ||
          !dequal(current.props.select, latestRef.current.props.select)
        ) {
          if (isValidation) {
            throw new Error(current.t('error:unspecific'))
          }

          return
        }

        if (!response?.state) {
          if (isRefresh) {
            return
          }

          throw new Error(current.t('error:unspecific'))
        }

        const successResponse = response as BuildFormStateSuccessResult

        if (isReset) {
          current.onReset()

          const fields = successResponse.state
          contextRef.current.setModified(false)
          prevFormStateRef.current = fields
          dispatchFieldsWithoutIncrementingFormSequence({ type: 'REPLACE_STATE', state: fields })
          return fields
        }

        if (isDocumentForm) {
          const { frontendURL, livePreviewURL, lockedState, previewURL, staleDataState, state } =
            successResponse

          if (savedDocument) {
            if (document.docConfig && 'upload' in document.docConfig && document.docConfig.upload) {
              delete state.file
            }

            document.setFrontendURL?.(frontendURL ?? null)

            if (
              livePreview?.isLivePreviewEnabled &&
              livePreview.typeofLivePreviewURL === 'function'
            ) {
              livePreview.setURL(livePreviewURL)
            }

            if (livePreview?.isPreviewEnabled) {
              livePreview.setPreviewURL(previewURL)
            }
          } else {
            if (document.docConfig?.lockDocuments !== false) {
              document.setDocumentIsLocked?.(true)

              if (lockedState?.user) {
                const lock = document.documentLockState.current
                const previousOwnerID = typeof lock?.user === 'object' ? lock?.user?.id : lock?.user

                const lockedUserID =
                  typeof lockedState.user === 'object' ? lockedState.user.id : lockedState.user

                if (!lock || lockedUserID !== previousOwnerID) {
                  document.documentLockState.current = {
                    hasShownLockedModal: lock?.hasShownLockedModal || false,
                    isLocked: true,
                    user: lockedState.user,
                  }

                  document.setCurrentEditor?.(lockedState.user as User)
                }

                if (lockedState.lastEditedAt) {
                  document.setLastUpdateTime(new Date(lockedState.lastEditedAt).getTime())
                }
              }
            }

            if (staleDataState?.isStale) {
              document.setIsStale?.(true)
            }
          }
        }

        const currentState = contextRef.current.fields ?? {}

        // Validation uses the server's field set.
        // Keep client-only fields without lastRenderedPath, such as Lexical block names.
        const stateToMerge = isValidation
          ? Object.fromEntries([
              ...Object.entries(currentState).filter(
                ([path, field]) =>
                  !field.lastRenderedPath &&
                  !current.props.select &&
                  !Object.entries(successResponse.state).some(
                    ([parentPath, parent]) =>
                      parent.passesCondition === false && path.startsWith(`${parentPath}.`),
                  ),
              ),
              ...Object.keys(successResponse.state).map((path) => [path, currentState[path] ?? {}]),
            ])
          : currentState

        const appliedState = mergeServerFormState({
          acceptValues,
          currentState: stateToMerge,
          incomingState: successResponse.state,
        })

        const preserveRetainedErrors =
          isRefresh && submitted && submissionErrorsRef.current?.persistAfterAutosave

        const merge = () => {
          if (isValidation) {
            prevFormStateRef.current = appliedState
            dispatchFieldsWithoutIncrementingFormSequence({
              type: 'REPLACE_STATE',
              state: appliedState,
            })
            return
          }

          dispatchFieldsWithoutIncrementingFormSequence({
            type: 'MERGE_SERVER_STATE',
            acceptValues,
            prevStateRef: prevFormStateRef,
            serverState: successResponse.state,
          })

          // Refresh validation cannot reproduce submit-time errors such as uniqueness failures.
          const submissionErrors = submissionErrorsRef.current
          if (preserveRetainedErrors && submissionErrors?.serverErrors) {
            const errors = getRetainedServerErrors({
              currentFields: contextRef.current.fields,
              errors: submissionErrors.serverErrors,
              previousFields: submissionErrors.fields,
            })
            if (errors.length) {
              dispatchFieldsWithoutIncrementingFormSequence({ type: 'ADD_SERVER_ERRORS', errors })
              submissionErrorsRef.current = {
                ...submissionErrors,
                fields: contextRef.current.fields,
                serverErrors: errors,
              }
            } else {
              submissionErrorsRef.current = undefined
            }
            setIsValid(!hasActiveValidationErrors(contextRef.current.fields))
          } else if (
            !(action.type === 'afterSave' && action.preserveSubmitted) &&
            submissionErrors?.isCurrent()
          ) {
            dispatchFieldsWithoutIncrementingFormSequence({
              type: 'ADD_SERVER_ERRORS',
              errors: Object.entries(submissionErrors.fields).flatMap(([path, field]) =>
                field.valid === false
                  ? [
                      {
                        message: field.errorMessage || current.t('error:correctInvalidFields'),
                        path,
                      },
                    ]
                  : [],
              ),
            })
          }
        }

        if (isRefresh) {
          React.startTransition(merge)
        } else {
          merge()
        }

        if (isRefresh || isValidation) {
          current.onApplied(
            preserveRetainedErrors ? contextRef.current.fields : appliedState,
            submitted,
          )
        }

        return preserveRetainedErrors ? contextRef.current.fields : appliedState
      } finally {
        if (controllerRef.current === controller) {
          controllerRef.current = null
          setIsInitializing(false)
        }
      }
    },
    [contextRef, dispatchFieldsWithoutIncrementingFormSequence, resetSequenceRef, prevFormStateRef],
  )

  const queueFormStateRefresh = useCallback<UseFormStateResult['queueFormStateRefresh']>(
    ({ force = false } = {}) => {
      void queueTask({
        priority: requestPriority.formState,
        task: ({ isCurrent }) => {
          if (!force && lastRefreshSequenceRef.current === formSequenceRef.current) {
            return Promise.resolve(undefined)
          }
          lastRefreshSequenceRef.current = formSequenceRef.current
          return refreshFormState({ type: 'refresh', isCurrent })
        },
      }).catch((err) => {
        console.error('Error refreshing form state', err) // eslint-disable-line no-console
      })
    },
    [formSequenceRef, queueTask, refreshFormState],
  )

  const validateFields = useCallback(
    async ({ isCurrent = () => true }: { isCurrent?: TaskContext['isCurrent'] } = {}) => {
      const { config, document, operation, parentDocumentForm, t, user } = latestRef.current
      const { id, collectionSlug } = document
      const validatedFieldState: FormState = {}
      let isValid = true

      const data = contextRef.current.getData()

      const validationPromises = Object.entries(contextRef.current.fields).map(
        async ([path, field]) => {
          const validatedField = { ...field }
          const pathSegments = path ? path.split('.') : []

          if (isFieldActive(contextRef.current.fields, path)) {
            let validationResult: boolean | string = validatedField.valid

            if ('validate' in field && typeof field.validate === 'function') {
              let valueToValidate = field.value

              if (field?.rows && Array.isArray(field.rows)) {
                valueToValidate = contextRef.current.getDataByPath(path)
              }

              validationResult = await field.validate(valueToValidate, {
                ...field,
                id,
                collectionSlug,
                // If there is a parent document form, we can get the data from that form
                blockData: undefined, // Will be expensive to get - not worth to pass to client-side validation, as this can be obtained by the user using `useFormFields()`
                data: parentDocumentForm?.getData ? parentDocumentForm.getData() : data,
                event: 'submit',
                operation,
                path: pathSegments,
                preferences: {} as any,
                req: {
                  payload: {
                    config,
                  },
                  t,
                  user,
                } as unknown as PayloadRequest,
                siblingData: contextRef.current.getSiblingData(path),
              })

              if (typeof validationResult === 'string') {
                validatedField.errorMessage = validationResult
                validatedField.valid = false
              } else {
                validatedField.valid = true
                validatedField.errorMessage = undefined
              }
            }

            if (validatedField.valid === false) {
              isValid = false
            }
          }

          validatedFieldState[path] = validatedField
        },
      )

      await Promise.all(validationPromises)

      if (!isCurrent()) {
        return false
      }

      if (!dequal(contextRef.current.fields, validatedFieldState)) {
        dispatchFieldsWithoutIncrementingFormSequence({
          type: 'REPLACE_STATE',
          state: validatedFieldState,
        })
      }

      setIsValid(isValid)

      return isValid
    },
    [contextRef, dispatchFieldsWithoutIncrementingFormSequence],
  )

  const validateForm = useCallback<UseFormStateResult['validateForm']>(
    async ({ isCurrent = () => true, isLocalSubmission = false, skipValidation = false } = {}) => {
      let didRefreshFormState = false
      let isValid = true

      if (!skipValidation && isLocalSubmission) {
        const fields = await refreshFormState({ type: 'validate', isCurrent })

        didRefreshFormState = Boolean(fields)
        isValid = !fields || Object.values(fields).every((field) => field.valid !== false)
      }

      if (!skipValidation && isValid && !latestRef.current.props.disableValidationOnSubmit) {
        isValid = await validateFields({ isCurrent })
      }

      const fields = contextRef.current.fields ?? {}
      const data = getDataFromFormState(fields, true)

      if (isCurrent()) {
        setIsValid(isValid)
      }

      return { data, didRefreshFormState, fields, isValid }
    },
    [contextRef, refreshFormState, validateFields],
  )

  const resetFormState = useCallback<UseFormStateResult['resetFormState']>(
    async (data) => {
      latestRef.current.onReset()
      submissionErrorsRef.current = undefined
      abortAndIgnore(abortControllerRef.current)
      abortAndIgnore(resetAbortControllerRef.current)
      await refreshFormState({ type: 'reset', data })
    },
    [refreshFormState],
  )

  const previousSelectRef = useRef<FormProps['select']>(undefined)

  useEffect(() => {
    if (!dequal(previousSelectRef.current, props.select)) {
      previousSelectRef.current = props.select
      abortAndIgnore(abortControllerRef.current)
      abortControllerRef.current = null
      setIsInitializing(true)
      queueFormStateRefresh({ force: true })
    }
  }, [props.select, queueFormStateRefresh])

  contextRef.current.validateForm = validateFields

  return useMemo(
    () => ({
      dispatchFields,
      dispatchFieldsWithoutIncrementingFormSequence,
      formState,
      getFormSequence,
      isInitializing: props.isInitializing || isInitializing,
      isModified,
      isValid,
      prevFormStateRef,
      queueFormStateRefresh,
      queueTask,
      refreshFormState,
      resetFormState,
      resetQueue,
      setIsValid,
      setModified,
      setModifiedWithoutTracking,
      submissionErrorsRef,
      validateForm,
    }),
    [
      dispatchFields,
      dispatchFieldsWithoutIncrementingFormSequence,
      getFormSequence,
      queueTask,
      resetQueue,
      setModifiedWithoutTracking,
      submissionErrorsRef,
      formState,
      prevFormStateRef,
      refreshFormState,
      isInitializing,
      props.isInitializing,
      isValid,
      isModified,
      queueFormStateRefresh,
      resetFormState,
      setIsValid,
      setModified,
      validateForm,
    ],
  )
}
