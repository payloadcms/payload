import type { FormState } from 'payload'

import { expect, test, vi } from 'vitest'
import { render, renderHook } from 'vitest-browser-react'

import { Form, useForm } from './index.js'

import { useFormState } from './useFormState.js'
import { useFormSubmission } from './useFormSubmission.js'

const { getFormState, setUploadProgress } = vi.hoisted(() => ({
  getFormState: vi.fn(),
  setUploadProgress: vi.fn(),
}))
vi.mock('../../providers/Auth/index.js', () => ({
  useAuth: () => ({ refreshCookie: vi.fn(), user: undefined }),
}))
vi.mock('../../providers/Config/index.js', () => ({ useConfig: () => ({ config: {} }) }))
vi.mock('../../providers/DocumentInfo/index.js', () => ({
  useDocumentInfo: () => ({ collectionSlug: 'posts', docConfig: {}, setUploadProgress }),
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
vi.mock('../../providers/UploadHandlers/index.js', () => ({
  useUploadHandlers: () => ({ getUploadHandler: vi.fn() }),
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
  const refreshFormState = vi.fn(async (): Promise<FormState> => fields)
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

test.each([
  { name: 'removed row', rows: [{ id: 'b' }], expectedPath: undefined },
  { name: 'moved row', rows: [{ id: 'b' }, { id: 'a' }], expectedPath: 'items.1.title' },
])('should retain a server error by row identity: $name', async ({ rows, expectedPath }) => {
  const { args, refreshFormState } = setup()
  const rejectedFields: FormState = {
    items: { rows: [{ id: 'a' }, { id: 'b' }] },
    'items.0.title': { value: 'duplicate', valid: false },
    'items.1.title': { value: 'duplicate', valid: true },
  }
  const refreshedFields: FormState = { items: { rows } }
  for (const [index] of rows.entries()) {
    refreshedFields[`items.${index}.title`] = { value: 'duplicate', valid: true }
  }
  args.contextRef.current.fields = refreshedFields
  args.contextRef.current.submitted = true
  args.submissionErrorsRef.current = {
    fields: rejectedFields,
    isCurrent: () => false,
    serverErrors: [{ path: 'items.0.title', message: 'Title must be unique' }],
  }
  refreshFormState.mockResolvedValueOnce(refreshedFields)
  const hook = await renderHook(() => useFormSubmission(args))
  await hook.result.current.submit({ skipValidation: true, submissionType: 'autosave' })
  if (expectedPath) {
    expect(args.dispatchFields).toHaveBeenCalledWith({
      type: 'ADD_SERVER_ERRORS',
      errors: [{ path: expectedPath, message: 'Title must be unique' }],
    })
    expect(args.setIsValid).toHaveBeenLastCalledWith(false)
  } else {
    expect(args.dispatchFields).not.toHaveBeenCalled()
    expect(args.setIsValid).toHaveBeenLastCalledWith(true)
  }
  await hook.unmount()
})

test('should retain a submit-only error on refreshes after an autosave until its value changes', async () => {
  const { args } = setup()
  const initialState: FormState = {
    title: { value: 'duplicate', valid: false, errorMessage: 'Title must be unique' },
    description: { value: 'original', valid: true },
  }
  args.contextRef.current.submitted = true
  const hook = await renderHook(() =>
    useFormState({
      contextRef: args.contextRef,
      onApplied: vi.fn(),
      onReset: vi.fn(),
      props: { initialState, isDocumentForm: true, schemaPath: 'posts' },
      resetSequenceRef: { current: 0 },
    }),
  )
  hook.result.current.submissionErrorsRef.current = {
    fields: initialState,
    isCurrent: () => false,
    persistAfterAutosave: true,
    serverErrors: [{ path: 'title', message: 'Title must be unique' }],
  }
  hook.result.current.dispatchFields({ type: 'UPDATE', path: 'description', value: 'edited' })
  getFormState.mockResolvedValue({
    state: {
      title: { value: 'duplicate', valid: true },
      description: { value: 'edited', valid: true },
    },
  })
  await hook.result.current.refreshFormState({ type: 'refresh' })
  expect(args.contextRef.current.fields.title).toMatchObject({
    valid: false,
    errorMessage: 'Title must be unique',
  })
  await expect.poll(() => hook.result.current.isValid).toBe(false)
  hook.result.current.dispatchFields({ type: 'UPDATE', path: 'title', value: 'unique' })
  getFormState.mockResolvedValue({
    state: {
      title: { value: 'unique', valid: true, errorMessage: '' },
      description: { value: 'edited', valid: true },
    },
  })
  await hook.result.current.refreshFormState({ type: 'refresh' })
  expect(args.contextRef.current.fields.title).toMatchObject({ valid: true })
  await expect.poll(() => hook.result.current.isValid).toBe(true)
  expect(hook.result.current.submissionErrorsRef.current).toBeUndefined()
  await hook.unmount()
})

test('should retain errors across consecutive autosaves but clear them on initialState replacement', async () => {
  const initialState: FormState = { title: { value: 'duplicate', valid: true } }
  getFormState.mockResolvedValue({
    state: { title: { value: 'duplicate', valid: true, errorMessage: '' } },
  })
  const action = vi.fn(
    async () =>
      new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } }),
  )
  action.mockResolvedValueOnce(
    new Response(
      JSON.stringify({ errors: [{ field: 'title', message: 'Title must be unique' }] }),
      { status: 400, headers: { 'Content-Type': 'application/json' } },
    ),
  )
  let form: ReturnType<typeof useForm>
  const Probe = () => {
    form = useForm()
    return null
  }
  const component = await render(
    <Form action={action} disableSuccessStatus initialState={initialState} isDocumentForm>
      <Probe />
    </Form>,
  )
  await form!.submit()
  expect(form!.getFields().title).toMatchObject({
    valid: false,
    errorMessage: 'Title must be unique',
  })
  await expect.poll(() => form!.submitted).toBe(true)
  for (let i = 0; i < 2; i++) {
    await form!.submit({ skipValidation: true, submissionType: 'autosave' })
    await expect
      .poll(() => form!.getFields().title)
      .toMatchObject({
        valid: false,
        errorMessage: 'Title must be unique',
      })
    await expect.poll(() => form!.isValid).toBe(false)
    expect(form!.submitted).toBe(true)
  }
  await component.rerender(
    <Form
      action={action}
      disableSuccessStatus
      initialState={{ title: { value: 'duplicate', valid: true } }}
      isDocumentForm
    >
      <Probe />
    </Form>,
  )
  await form!.submit({ skipValidation: true, submissionType: 'autosave' })
  expect(form!.getFields().title).toMatchObject({ valid: true })
  await expect.poll(() => form!.isValid).toBe(true)
  await component.unmount()
})

test.each([false, true])(
  'should clear obsolete block filter errors on refresh (after autosave: %s)',
  async (persistAfterAutosave) => {
    const { args } = setup()
    const initialState: FormState = {
      blocks: {
        rows: [{ id: 'a', blockType: 'blockOne' }],
        value: 1,
        blocksFilterOptions: ['blockTwo'],
        errorPaths: ['blocks.0.id'],
      },
      'blocks.0.id': { value: 'a', valid: false, errorMessage: 'Block not allowed' },
      enabledBlocks: { value: 'blockTwo' },
    }
    args.contextRef.current.submitted = true
    const hook = await renderHook(() =>
      useFormState({
        contextRef: args.contextRef,
        onApplied: vi.fn(),
        onReset: vi.fn(),
        props: { initialState, isDocumentForm: true, schemaPath: 'posts' },
        resetSequenceRef: { current: 0 },
      }),
    )
    hook.result.current.submissionErrorsRef.current = {
      fields: initialState,
      isCurrent: () => false,
      persistAfterAutosave,
      serverErrors: [{ path: 'blocks.0.id', message: 'Block not allowed' }],
    }
    hook.result.current.dispatchFields({ type: 'UPDATE', path: 'enabledBlocks', value: 'blockOne' })
    getFormState.mockResolvedValue({
      state: {
        blocks: { ...initialState.blocks, blocksFilterOptions: ['blockOne'], errorPaths: [] },
        'blocks.0.id': { value: 'a', valid: true, errorMessage: '' },
        enabledBlocks: { value: 'blockOne' },
      },
    })
    await hook.result.current.refreshFormState({ type: 'refresh' })
    expect(args.contextRef.current.fields['blocks.0.id'].valid).toBe(true)
    expect(args.contextRef.current.fields.blocks.errorPaths).toEqual([])
    await hook.unmount()
  },
)

test.each([
  {
    name: 'inactive ancestor',
    previous: { group: { passesCondition: true }, 'group.title': { value: 'duplicate' } },
    current: {
      group: { passesCondition: false },
      'group.title': { value: 'duplicate', passesCondition: true },
    },
    path: 'group.title',
  },
  {
    name: 'changed group descendant',
    previous: { group: { passesCondition: true }, 'group.title': { value: 'duplicate' } },
    current: { group: { passesCondition: true }, 'group.title': { value: 'unique' } },
    path: 'group',
  },
  {
    name: 'changed block options',
    previous: {
      blocks: {
        rows: [{ id: 'a', blockType: 'blockOne' }],
        blocksFilterOptions: ['blockTwo'],
        value: 1,
      },
      'blocks.0.id': { value: 'a' },
    },
    current: {
      blocks: {
        rows: [{ id: 'a', blockType: 'blockOne' }],
        blocksFilterOptions: ['blockOne'],
        value: 1,
      },
      'blocks.0.id': { value: 'a' },
    },
    path: 'blocks.0.id',
  },
])(
  'should discard an obsolete server error after autosave: $name',
  async ({ previous, current, path }) => {
    const { args, refreshFormState } = setup()
    args.contextRef.current.fields = current as FormState
    args.contextRef.current.submitted = true
    args.submissionErrorsRef.current = {
      fields: previous as FormState,
      isCurrent: () => false,
      serverErrors: [{ path, message: 'Invalid' }],
    }
    refreshFormState.mockResolvedValueOnce(current as FormState)
    const hook = await renderHook(() => useFormSubmission(args))
    await hook.result.current.submit({ skipValidation: true, submissionType: 'autosave' })
    expect(args.dispatchFields).not.toHaveBeenCalled()
    expect(args.submissionErrorsRef.current).toBeUndefined()
    expect(args.setIsValid).toHaveBeenLastCalledWith(true)
    await hook.unmount()
  },
)

test('should keep validity false when an unvalidated autosave succeeds but refresh fails', async () => {
  const { args, refreshFormState } = setup()
  const error = { path: 'title', message: 'Title must be unique' }
  const fields: FormState = {
    title: { value: 'duplicate', valid: false, errorMessage: error.message },
  }
  args.contextRef.current.fields = fields
  args.contextRef.current.submitted = true
  args.submissionErrorsRef.current = { fields, isCurrent: () => false, serverErrors: [error] }
  refreshFormState.mockRejectedValueOnce(new Error('Refresh failed'))
  const hook = await renderHook(() => useFormSubmission(args))
  await hook.result.current.submit({ skipValidation: true, submissionType: 'autosave' })
  expect(args.contextRef.current.submitted).toBe(true)
  expect(args.setIsValid).toHaveBeenLastCalledWith(false)
  expect(args.submissionErrorsRef.current).toMatchObject({
    persistAfterAutosave: true,
    serverErrors: [error],
  })
  await hook.unmount()
})

test('should ignore a stale invalid descendant when its ancestor is hidden after autosave', async () => {
  const { args } = setup()
  const initialState: FormState = {
    group: { passesCondition: true },
    'group.title': { value: 'duplicate', valid: false, errorMessage: 'Invalid' },
    enabled: { value: true },
  }
  args.contextRef.current.submitted = true
  const hook = await renderHook(() =>
    useFormState({
      contextRef: args.contextRef,
      onApplied: vi.fn(),
      onReset: vi.fn(),
      props: { initialState, isDocumentForm: true, schemaPath: 'posts' },
      resetSequenceRef: { current: 0 },
    }),
  )
  hook.result.current.submissionErrorsRef.current = {
    fields: initialState,
    isCurrent: () => false,
    persistAfterAutosave: true,
    serverErrors: [{ path: 'group.title', message: 'Invalid' }],
  }
  hook.result.current.setIsValid(false)
  hook.result.current.dispatchFields({ type: 'UPDATE', path: 'enabled', value: false })
  getFormState.mockResolvedValue({
    state: {
      group: { passesCondition: false },
      enabled: { value: false },
    },
  })
  await hook.result.current.refreshFormState({ type: 'refresh' })
  // The actual metadata merge preserves client data for omitted descendants.
  expect(args.contextRef.current.fields['group.title'].valid).toBe(false)
  await expect.poll(() => hook.result.current.isValid).toBe(true)
  expect(hook.result.current.submissionErrorsRef.current).toBeUndefined()
  args.contextRef.current.getData = () => ({})
  const validation = await hook.result.current.validateForm()
  expect(validation.isValid).toBe(true)
  await hook.unmount()
})

test.each([false, true])(
  'should validate descendants only when their ancestor passes its condition (%s)',
  async (passesCondition) => {
    const { args } = setup()
    const validate = vi.fn(() => 'Invalid')
    const initialState: FormState = {
      group: { passesCondition },
      'group.title': { value: 'test', valid: false, validate },
    }
    args.contextRef.current.getData = () => ({})
    args.contextRef.current.getSiblingData = () => ({})
    const hook = await renderHook(() =>
      useFormState({
        contextRef: args.contextRef,
        onApplied: vi.fn(),
        onReset: vi.fn(),
        props: { initialState, isDocumentForm: true, schemaPath: 'posts' },
        resetSequenceRef: { current: 0 },
      }),
    )
    const validation = await hook.result.current.validateForm()
    expect(validation.isValid).toBe(!passesCondition)
    expect(validate).toHaveBeenCalledTimes(passesCondition ? 1 : 0)
    await hook.unmount()
  },
)

test('should retain other errors in a block when its filter starts allowing the block type', async () => {
  const { args } = setup()
  const initialState: FormState = {
    blocks: {
      rows: [
        { id: 'a', blockType: 'blockOne' },
        { id: 'b', blockType: 'blockTwo' },
      ],
      value: 2,
      blocksFilterOptions: ['blockOne'],
      errorPaths: ['blocks.0.title', 'blocks.1.id'],
    },
    'blocks.0.title': { value: 'duplicate', valid: false, errorMessage: 'Title must be unique' },
    'blocks.1.id': { value: 'b', valid: false, errorMessage: 'Block not allowed' },
    enabledBlocks: { value: 'blockOne' },
  }
  args.contextRef.current.submitted = true
  const hook = await renderHook(() =>
    useFormState({
      contextRef: args.contextRef,
      onApplied: vi.fn(),
      onReset: vi.fn(),
      props: { initialState, isDocumentForm: true, schemaPath: 'posts' },
      resetSequenceRef: { current: 0 },
    }),
  )
  hook.result.current.submissionErrorsRef.current = {
    fields: initialState,
    isCurrent: () => false,
    persistAfterAutosave: true,
    serverErrors: [
      { path: 'blocks.0.title', message: 'Title must be unique' },
      { path: 'blocks.1.id', message: 'Block not allowed' },
    ],
  }
  hook.result.current.dispatchFields({ type: 'UPDATE', path: 'enabledBlocks', value: 'both' })
  getFormState.mockResolvedValue({
    state: {
      blocks: {
        ...initialState.blocks,
        blocksFilterOptions: ['blockOne', 'blockTwo'],
        errorPaths: [],
      },
      'blocks.0.title': { value: 'duplicate', valid: true, errorMessage: '' },
      'blocks.1.id': { value: 'b' },
      enabledBlocks: { value: 'both' },
    },
  })
  await hook.result.current.refreshFormState({ type: 'refresh' })
  expect(args.contextRef.current.fields['blocks.1.id'].valid).toBe(true)
  expect(args.contextRef.current.fields['blocks.0.title']).toMatchObject({
    valid: false,
    errorMessage: 'Title must be unique',
  })
  expect(args.contextRef.current.fields.blocks.errorPaths).toEqual(['blocks.0.title'])
  await expect.poll(() => hook.result.current.isValid).toBe(false)
  await hook.unmount()
})

test.each([false, true])(
  'should retain submit-only errors after a cancelled post-autosave refresh only if not reset (%s)',
  async (reset) => {
    const initialState: FormState = {
      title: { value: 'duplicate', valid: true },
      description: { value: 'original', valid: true },
    }
    const refreshedState = {
      title: { value: 'duplicate', valid: true, errorMessage: '' },
      description: { value: 'edited', valid: true },
    }
    getFormState.mockResolvedValue({ state: refreshedState })
    const action = vi.fn(
      async () =>
        new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } }),
    )
    action.mockResolvedValueOnce(
      new Response(
        JSON.stringify({ errors: [{ field: 'title', message: 'Title must be unique' }] }),
        { status: 400, headers: { 'Content-Type': 'application/json' } },
      ),
    )
    let form: ReturnType<typeof useForm>
    const Probe = () => {
      form = useForm()
      return null
    }
    const component = await render(
      <Form action={action} disableSuccessStatus initialState={initialState} isDocumentForm>
        <Probe />
      </Form>,
    )
    await form!.submit()
    await expect.poll(() => form!.submitted).toBe(true)
    expect(form!.getFields().title.valid).toBe(false)

    let finishRefresh: ((value: { state: FormState }) => void) | undefined
    getFormState.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishRefresh = resolve
        }),
    )
    const autosave = form!.submit({
      disableFormWhileProcessing: false,
      skipValidation: true,
      submissionType: 'autosave',
    })
    await expect.poll(() => finishRefresh).toBeTypeOf('function')
    if (reset) {
      await component.rerender(
        <Form
          action={action}
          disableSuccessStatus
          initialState={{ ...initialState, description: { value: 'reset', valid: true } }}
          isDocumentForm
        >
          <Probe />
        </Form>,
      )
    } else {
      form!.dispatchFields({ type: 'UPDATE', path: 'description', value: 'edited' })
    }
    finishRefresh!({ state: refreshedState })
    await autosave
    await form!.submit({ skipValidation: true, submissionType: 'autosave' })
    await expect
      .poll(() => form!.getFields().title)
      .toMatchObject({
        valid: reset,
        errorMessage: reset ? '' : 'Title must be unique',
      })
    await expect.poll(() => form!.isValid).toBe(reset)
    await component.unmount()
  },
)
