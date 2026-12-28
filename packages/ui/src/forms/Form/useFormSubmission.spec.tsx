import { expect, test, vi } from 'vitest'
import { renderHook } from 'vitest-browser-react'

import { useFormState } from './useFormState.js'
import { useFormSubmission } from './useFormSubmission.js'

const { getFormState } = vi.hoisted(() => ({ getFormState: vi.fn() }))
vi.mock('../../providers/Auth/index.js', () => ({ useAuth: () => ({ user: undefined }) }))
vi.mock('../../providers/Config/index.js', () => ({ useConfig: () => ({ config: {} }) }))
vi.mock('../../providers/DocumentInfo/index.js', () => ({
  useDocumentInfo: () => ({ collectionSlug: 'posts', docConfig: {}, setUploadProgress: vi.fn() }),
}))
vi.mock('../../providers/FormErrorHandler/index.js', () => ({ useFormErrorHandler: () => vi.fn() }))
vi.mock('../../providers/Locale/index.js', () => ({ useLocale: () => undefined }))
vi.mock('../../providers/Operation/index.js', () => ({ useOperation: () => 'update' }))
vi.mock('../../providers/RouterAdapter/index.js', () => ({ useRouter: () => ({ push: vi.fn() }) }))
vi.mock('../../providers/RouteTransition/index.js', () => ({
  useRouteTransition: () => ({ startRouteTransition: vi.fn() }),
}))
vi.mock('../../providers/ServerFunctions/index.js', () => ({
  useServerFunctions: () => ({ getFormState }),
}))
vi.mock('../../providers/Translation/index.js', () => ({
  useTranslation: () => ({ i18n: { language: 'en' }, t: (key: string) => key }),
}))
vi.mock('../../providers/UploadSessions/index.js', () => ({
  UploadContinuesInBackgroundError: class extends Error {},
  useOptionalUploadSessions: () => undefined,
}))
vi.mock('../../elements/Toasts/fieldErrors.js', () => ({ FieldErrorsToast: vi.fn() }))

type Args = Parameters<typeof useFormSubmission>[0]

function setup() {
  const fields = { title: { value: '', valid: false, errorMessage: 'Title is required' } }
  const action = vi.fn(
    async () =>
      new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } }),
  )
  const refreshFormState = vi.fn(async () => fields)
  const contextRef = {
    current: { fields, submitted: false, createFormData: async () => new FormData() },
  } as unknown as Args['contextRef']
  const validateForm = vi.fn(async ({ skipValidation }: { skipValidation?: boolean } = {}) => ({
    data: { title: '' },
    didRefreshFormState: false,
    fields,
    isValid: Boolean(skipValidation),
  }))
  const args = {
    contextRef,
    dispatchFields: vi.fn(),
    formRef: { current: null },
    getFormSequence: () => 0,
    isMountedRef: { current: true },
    prevFormStateRef: { current: fields },
    props: { action, disableSuccessStatus: true, isDocumentForm: true },
    queueFormStateRefresh: vi.fn(),
    queueTask: async ({ task }) => ({
      status: 'completed',
      value: await task({ isCurrent: () => true, isQueueReset: () => false }),
    }),
    refreshFormState,
    resetSequenceRef: { current: 0 },
    setIsValid: vi.fn(),
    setModified: vi.fn(),
    submissionErrorsRef: { current: undefined },
    validateForm,
  } as unknown as Args
  return { action, args, refreshFormState, validateForm }
}

test('should keep the submitted state and refresh validation after an unvalidated autosave', async () => {
  const { action, args, refreshFormState } = setup()
  const hook = await renderHook(() => useFormSubmission(args))

  await hook.result.current.submit()
  expect(args.contextRef.current.submitted).toBe(true)
  expect(action).not.toHaveBeenCalled()

  await hook.result.current.submit({ skipValidation: true, submissionType: 'autosave' })
  expect(action).toHaveBeenCalledTimes(1)
  expect(args.contextRef.current.submitted).toBe(true)
  expect(args.setIsValid).toHaveBeenLastCalledWith(false)
  expect(refreshFormState).toHaveBeenLastCalledWith(
    expect.objectContaining({ type: 'afterSave', preserveSubmitted: true }),
  )
  await hook.unmount()
})

test('should keep manual draft saves clearing submitted state', async () => {
  const { args, refreshFormState } = setup()
  const hook = await renderHook(() => useFormSubmission(args))

  await hook.result.current.submit()
  expect(args.contextRef.current.submitted).toBe(true)

  await hook.result.current.submit({ skipValidation: true })
  expect(args.contextRef.current.submitted).toBe(false)
  expect(refreshFormState).toHaveBeenLastCalledWith(
    expect.not.objectContaining({ preserveSubmitted: true }),
  )
  await hook.unmount()
})

test('should not show submitted errors on an autosave before any invalid publish', async () => {
  const { args, refreshFormState } = setup()
  const hook = await renderHook(() => useFormSubmission(args))

  await hook.result.current.submit({ skipValidation: true, submissionType: 'autosave' })
  expect(args.contextRef.current.submitted).toBe(false)
  expect(refreshFormState).toHaveBeenLastCalledWith(
    expect.not.objectContaining({ preserveSubmitted: true }),
  )
  await hook.unmount()
})

test('should clear submitted state once validating submission succeeds', async () => {
  const { args, validateForm, refreshFormState } = setup()
  const hook = await renderHook(() => useFormSubmission(args))

  await hook.result.current.submit()
  expect(args.contextRef.current.submitted).toBe(true)
  validateForm.mockResolvedValueOnce({
    data: { title: 'valid' },
    didRefreshFormState: false,
    fields: { title: { value: 'valid', valid: true, errorMessage: '' } },
    isValid: true,
  })
  await hook.result.current.submit()
  expect(args.contextRef.current.submitted).toBe(false)
  expect(refreshFormState).toHaveBeenLastCalledWith(
    expect.not.objectContaining({ preserveSubmitted: true }),
  )
  await hook.unmount()
})

test('should request validated field state for a previously submitted autosave, but not a manual draft', async () => {
  getFormState.mockImplementation(async ({ skipValidation }: { skipValidation: boolean }) => ({
    state: {
      title: {
        errorMessage: skipValidation ? undefined : 'Title is required',
        valid: skipValidation,
        value: '',
      },
    },
  }))
  const { args } = setup()
  args.contextRef.current.submitted = true
  const hook = await renderHook(() =>
    useFormState({
      contextRef: args.contextRef,
      onApplied: vi.fn(),
      onReset: vi.fn(),
      props: {
        initialState: args.contextRef.current.fields,
        isDocumentForm: true,
        schemaPath: 'posts',
      },
      resetSequenceRef: { current: 0 },
    }),
  )

  const result = await hook.result.current.refreshFormState({
    acceptValues: true,
    preserveSubmitted: true,
    refreshPermissions: false,
    savedDocument: { title: '' },
    type: 'afterSave',
  })
  expect(getFormState).toHaveBeenLastCalledWith(expect.objectContaining({ skipValidation: false }))
  expect(result?.title).toMatchObject({ errorMessage: 'Title is required', valid: false })

  const draft = await hook.result.current.refreshFormState({
    acceptValues: true,
    refreshPermissions: false,
    savedDocument: { title: '' },
    type: 'afterSave',
  })
  expect(getFormState).toHaveBeenLastCalledWith(expect.objectContaining({ skipValidation: true }))
  expect(draft?.title).toMatchObject({ valid: true })
  await hook.unmount()
})

test.each([
  { name: 'unchanged field', value: 'duplicate', passesCondition: true, retain: true },
  { name: 'changed field', value: 'unique', passesCondition: true, retain: false },
  { name: 'hidden field', value: 'duplicate', passesCondition: false, retain: false },
])(
  'should retain only applicable server errors after an autosave: $name',
  async ({ value, passesCondition, retain }) => {
    const { args, refreshFormState } = setup()
    const serverError = { path: 'title', message: 'Title must be unique' }
    const rejectedFields = {
      title: { value: 'duplicate', valid: false, errorMessage: serverError.message },
    }
    const refreshedFields = {
      title: { value, valid: true, errorMessage: '', passesCondition },
    }
    args.contextRef.current.fields = refreshedFields
    args.contextRef.current.submitted = true
    args.submissionErrorsRef.current = {
      fields: rejectedFields,
      isCurrent: () => false,
      serverErrors: [serverError],
    }
    refreshFormState.mockResolvedValueOnce(refreshedFields)
    const hook = await renderHook(() => useFormSubmission(args))

    await hook.result.current.submit({ skipValidation: true, submissionType: 'autosave' })

    if (retain) {
      expect(args.dispatchFields).toHaveBeenCalledWith({
        type: 'ADD_SERVER_ERRORS',
        errors: [serverError],
      })
      expect(args.submissionErrorsRef.current?.serverErrors).toEqual([serverError])
      expect(args.setIsValid).toHaveBeenLastCalledWith(false)
    } else {
      expect(args.dispatchFields).not.toHaveBeenCalled()
      expect(args.submissionErrorsRef.current).toBeUndefined()
      expect(args.setIsValid).toHaveBeenLastCalledWith(true)
    }
    await hook.unmount()
  },
)
