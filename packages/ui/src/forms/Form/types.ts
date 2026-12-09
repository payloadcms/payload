import type {
  ClientField,
  Data,
  FormField,
  FormState,
  OnUploadProgress,
  Row,
  SelectType,
  User,
  ValidationFieldError,
} from 'payload'
import type React from 'react'
import type { Dispatch } from 'react'

export type Preferences = {
  [key: string]: unknown
}

export type FormOnSuccess<T = unknown, C = Record<string, unknown>> = (
  json: T,
  ctx?: {
    /**
     * Arbitrary context passed to the onSuccess callback.
     */
    context?: C
    /**
     * The form state that was sent with the request when retrieving the `json` arg.
     */
    formState?: FormState
    /**
     * Returns `true` while this submission still matches the current form state and form instance.
     * Local field value changes, resetting or replacing the form, and unmounting invalidate the submission.
     * Recheck after awaiting work before applying response-driven state changes.
     */
    isCurrent?: () => boolean
    /**
     * Returns `true` after the form's request queue is reset, including form replacement or unmounting.
     * Field value changes alone leave this `false`.
     */
    isQueueReset?: () => boolean
  },
) => Promise<void> | void

export type FormProps = {
  beforeSubmit?: ((args: { formState: FormState }) => Promise<FormState>)[]
  children?: React.ReactNode
  className?: string
  disabled?: boolean
  disableSuccessStatus?: boolean
  /**
   * If you would like to solely leverage server-side validation on submit,
   * you can disable checks that the form makes before it submits
   */
  disableValidationOnSubmit?: boolean
  /**
   * If you don't want the form to be a <form> element, you can pass a string here to use as the wrapper element.
   */
  el?: string
  /**
   * By default, the form will get the field schema (not data) from the current document. If you pass this in, you can override that behavior.
   * This is very useful for sub-forms, where the form's field schema is not necessarily the field schema of the current document (e.g. for the Blocks
   * feature of the Lexical Rich Text field)
   */
  fields?: ClientField[]
  handleResponse?: (
    res: Response,
    successToast: (value: string) => void,
    errorToast: (value: string) => void,
  ) => unknown
  initialState?: FormState
  /**
   * Determines if this Form is the main, top-level Form of a document. If set to true, the
   * Form's children will be wrapped in a DocumentFormContext, which lets you access this document
   * Form's data and fields from any child component - even if that child component is wrapped in a child
   * Form (e.g. a lexical block).
   */
  isDocumentForm?: boolean
  isInitializing?: boolean
  log?: boolean
  /**
   * Called with the updated form state after edits or validation for a local submission.
   * Its return value is ignored, and callbacks are not awaited.
   */
  onChange?: ((args: { formState: FormState; submitted: boolean }) => void)[]
  onSubmit?: (fields: FormState, data: Data) => void
  /**
   * Handles successful submissions, including stale explicit document saves that still need metadata updates.
   * Check `ctx.isCurrent()` before applying response values.
   */
  onSuccess?: FormOnSuccess
  /** Persistent read-only state used when rendering fields on the server. */
  readOnly?: boolean
  redirect?: string
  /** Identifies the server schema edited by this form. Defaults to the document schema for document forms. */
  schemaPath?: string
  /** Restricts the form to the selected fields, e.g. in the bulk edit drawer. */
  select?: SelectType
  submitted?: boolean
  uuid?: string
  validationOperation?: 'create' | 'update'
  waitForAutocomplete?: boolean
  /** Identifies a widget form independently of any surrounding document. */
  widgetSlug?: string
} & (
  | {
      action: (formData: FormData) => Promise<void>
    }
  | {
      action?: string
      method?: 'DELETE' | 'GET' | 'PATCH' | 'POST'
    }
)

export type SubmitOptions<C = Record<string, unknown>> = {
  /** Accept server values and row structure; defaults to preserving existing local values and rows. */
  acceptValues?: boolean
  action?: string
  /**
   * If you want to pass additional data to the onSuccess callback, you can use this context object.
   *
   * @experimental This property is experimental and may change in the future.
   */
  context?: C
  /**
   * When true, will disable the form while it is processing.
   * @default true
   */
  disableFormWhileProcessing?: boolean
  /**
   * When true, will disable the success toast after form submission.
   * @default false
   */
  disableSuccessStatus?: boolean
  method?: string
  /** @internal Reconcile an autosave invalidated by edits in the current form. */
  onStaleRequest?: () => void
  overrides?: ((formState) => FormData) | Record<string, unknown>
  /**
   * When true, will skip validation before submitting the form.
   * @default false
   */
  skipValidation?: boolean
  /**
   * Ranks this submission in the form's request queue: `submit` before `autosave`.
   * `autosave` also marks the form as processing in the background.
   * @default 'submit'
   */
  submissionType?: 'autosave' | 'submit'
}

export type DispatchFields = React.Dispatch<any>

export type Submit = <T extends Response, C extends Record<string, unknown>>(
  options?: SubmitOptions<C>,
  e?: React.FormEvent<HTMLFormElement>,
) => Promise</**
 * Returns the form state and the response from the server.
 *
 * @experimental - Note: the `{ res: ... }` return type is experimental and may change in the future. Use at your own risk.
 */
{ formState?: FormState; res: T } | void>

export type ValidateForm = () => Promise<boolean>

export type CreateFormData = (
  overrides?: Record<string, unknown>,
  /**
   * If mergeOverrideData true, the data will be merged with the existing data in the form state.
   * @default true
   */
  options?: {
    /**
     * The URL the form data is sent to. Its locale and upload edits are kept with an upload that
     * finishes the save in the background.
     */
    action?: string
    /**
     * If provided, will use this instead of of derived data from the current form state.
     */
    data?: Data
    mergeOverrideData?: boolean
    /** Reports bytes sent when the file is uploaded to storage before the save request. */
    onUploadProgress?: OnUploadProgress
  },
) => FormData | Promise<FormData>

export type GetFields = () => FormState
export type GetField = (path: string) => FormField
export type GetData = () => Data
export type GetSiblingData = (path: string) => Data
export type GetDataByPath = <T = unknown>(path: string) => T
export type SetModified = (modified: boolean) => void
export type SetSubmitted = (submitted: boolean) => void
export type SetProcessing = (processing: boolean) => void

export type Reset = (data: unknown) => Promise<void>

export type REPLACE_STATE = {
  optimize?: boolean
  state: FormState
  type: 'REPLACE_STATE'
}

export type REMOVE = {
  path: string
  type: 'REMOVE'
}

export type MODIFY_CONDITION = {
  path: string
  result: boolean
  type: 'MODIFY_CONDITION'
  user: User
}

export type UPDATE = {
  path: string
  type: 'UPDATE'
} & Partial<FormField>

export type UPDATE_MANY = {
  formState: FormState
  type: 'UPDATE_MANY'
}

export type REMOVE_ROW = {
  path: string
  rowIndex: number
  type: 'REMOVE_ROW'
}

export type ADD_ROW = {
  blockType?: string
  path: string
  rowIndex?: number
  subFieldState?: FormState
  type: 'ADD_ROW'
}

export type MERGE_SERVER_STATE = {
  acceptValues?: boolean
  /**
   * The field state when a save started. Server values replace only the paths not edited since,
   * so edits made while the save ran stay as unsaved changes.
   */
  keepEditsSince?: FormState
  prevStateRef?: React.RefObject<FormState>
  serverState: FormState
  type: 'MERGE_SERVER_STATE'
}

export type REPLACE_ROW = {
  blockType?: string
  path: string
  rowIndex: number
  subFieldState?: FormState
  type: 'REPLACE_ROW'
}

export type DUPLICATE_ROW = {
  path: string
  rowIndex: number
  type: 'DUPLICATE_ROW'
}

export type MOVE_ROW = {
  moveFromIndex: number
  moveToIndex: number
  path: string
  type: 'MOVE_ROW'
}

export type ADD_SERVER_ERRORS = {
  errors: ValidationFieldError[]
  type: 'ADD_SERVER_ERRORS'
}

export type SET_ROW_COLLAPSED = {
  path: string
  type: 'SET_ROW_COLLAPSED'
  updatedRows: Row[]
}

export type SET_ALL_ROWS_COLLAPSED = {
  path: string
  type: 'SET_ALL_ROWS_COLLAPSED'
  updatedRows: Row[]
}

export type FieldAction =
  | ADD_ROW
  | ADD_SERVER_ERRORS
  | DUPLICATE_ROW
  | MERGE_SERVER_STATE
  | MODIFY_CONDITION
  | MOVE_ROW
  | REMOVE
  | REMOVE_ROW
  | REPLACE_ROW
  | REPLACE_STATE
  | SET_ALL_ROWS_COLLAPSED
  | SET_ROW_COLLAPSED
  | UPDATE
  | UPDATE_MANY

export type FormFieldsContext = [FormState, Dispatch<FieldAction>]

export type Context = {
  addFieldRow: ({
    blockType,
    path,
    rowIndex,
    schemaPath,
    subFieldState,
  }: {
    blockType?: string
    path: string
    rowIndex?: number
    schemaPath: string
    subFieldState?: FormState
  }) => void
  buildRowErrors: () => void
  createFormData: CreateFormData
  disabled: boolean
  dispatchFields: Dispatch<FieldAction>
  /**
   * Form context fields may be outdated and should not be relied on. Instead, prefer `useFormFields`.
   */
  fields: FormState
  formRef: React.RefObject<HTMLFormElement>
  getData: GetData
  getDataByPath: GetDataByPath
  getField: GetField
  getFields: GetFields
  getSiblingData: GetSiblingData
  initializing: boolean
  /**
   * Tracks wether the form state passes validation.
   * For example the state could be submitted but invalid as field errors have been returned.
   */
  isValid: boolean
  moveFieldRow: ({
    moveFromIndex,
    moveToIndex,
    path,
  }: {
    moveFromIndex: number
    moveToIndex: number
    path: string
  }) => void
  removeFieldRow: ({ path, rowIndex }: { path: string; rowIndex: number }) => void
  replaceFieldRow: ({
    blockType,
    path,
    rowIndex,
    schemaPath,
    subFieldState,
  }: {
    blockType?: string
    path: string
    rowIndex: number
    schemaPath: string
    subFieldState?: FormState
  }) => void
  replaceState: (state: FormState) => void
  reset: Reset
  /**
   * If the form has started processing in the background (e.g.
   * if autosave is running), this will be true.
   */
  setBackgroundProcessing: SetProcessing
  setDisabled: (disabled: boolean) => void
  setIsValid: (processing: boolean) => void
  setModified: SetModified
  setProcessing: SetProcessing
  setSubmitted: SetSubmitted
  submit: Submit
  /** Current submission state; use `useFormSubmitted` to subscribe to changes. */
  submitted?: boolean
  uuid?: string
  validateForm: ValidateForm
}
