import type { LabelFunction } from 'payload'
import type { AriaAttributes } from 'react'
import type {
  ClassNamesConfig,
  CommonProps,
  GroupBase,
  Props as ReactSelectStateManagerProps,
  StylesConfig,
} from 'react-select'

import type { DocumentDrawerProps } from '../DocumentDrawer/types.js'

export type CustomSelectProps = {
  clearValueLabel?: string
  disableKeyDown?: boolean
  disableMouseDown?: boolean
  draggableProps?: any
  droppableRef?: React.RefObject<HTMLDivElement | null>
  editableProps?: (
    data: Option<{ label: string; value: string }>,
    className: string,
    selectProps: ReactSelectStateManagerProps,
  ) => any
  /** Force the portaled menu to render with a specific theme, independent of the control's ambient theme. */
  menuPortalTheme?: 'dark' | 'light'
  onDelete?: DocumentDrawerProps['onDelete']
  onDocumentOpen?: (args: {
    collectionSlug: string
    hasReadPermission: boolean
    id: number | string
    openInNewTab?: boolean
  }) => void
  onDuplicate?: DocumentDrawerProps['onSave']
  onSave?: DocumentDrawerProps['onSave']
  removeValueLabel?: string
  valueContainerLabel?: string
}

// augment the types for the `Select` component from `react-select`
// this is to include the `selectProps` prop at the top-level `Select` component
// @ts-expect-error-next-line // TODO Fix this - moduleResolution 16 breaks our declare module
declare module 'react-select/dist/declarations/src/Select' {
  export interface Props<Option, IsMulti extends boolean, Group extends GroupBase<Option>> {
    customProps?: CustomSelectProps
  }
}

// augment the types for the `CommonPropsAndClassName` from `react-select`
// this will include the `selectProps` prop to every `react-select` component automatically
// @ts-expect-error-next-line // TODO Fix this - moduleResolution 16 breaks our declare module
declare module 'react-select/dist/declarations/src' {
  export interface CommonPropsAndClassName<
    Option,
    IsMulti extends boolean,
    Group extends GroupBase<Option>,
  > extends CommonProps<Option, IsMulti, Group> {
    customProps?: CustomSelectProps & ReactSelectStateManagerProps<Option, IsMulti, Group>
  }
}

export type Option<TValue = unknown> = {
  [key: string]: unknown
  //* The ID is used to identify the option in the UI. If it doesn't exist and value cannot be transformed into a string, sorting won't work */
  id?: string
  value: TValue
}

export type OptionGroup = {
  label: string
  options: Option[]
}

export type ReactSelectAdapterProps = {
  'aria-describedby'?: AriaAttributes['aria-describedby']
  'aria-invalid'?: AriaAttributes['aria-invalid']
  'aria-label'?: AriaAttributes['aria-label']
  'aria-labelledby'?: AriaAttributes['aria-labelledby']
  'aria-required'?: AriaAttributes['aria-required']
  backspaceRemovesValue?: boolean
  blurInputOnSelect?: boolean
  captureMenuScroll?: boolean
  className?: string
  classNames?: ClassNamesConfig<Option, boolean, GroupBase<Option>>
  components?: {
    [key: string]: React.FC<any>
  }
  customProps?: CustomSelectProps
  disabled?: boolean
  filterOption?:
    | ((
        {
          allowEdit,
          data,
          label,
          value,
        }: { allowEdit: boolean; data: Option; label: string; value: string },
        search: string,
      ) => boolean)
    | undefined
  formatOptionLabel?: ReactSelectStateManagerProps<
    Option,
    boolean,
    GroupBase<Option>
  >['formatOptionLabel']
  getOptionLabel?: ReactSelectStateManagerProps<
    Option,
    boolean,
    GroupBase<Option>
  >['getOptionLabel']
  getOptionValue?: ReactSelectStateManagerProps<
    Option,
    boolean,
    GroupBase<Option>
  >['getOptionValue']
  id?: string
  inputId?: string
  isClearable?: boolean
  /** Allows you to create own values in the UI despite them not being pre-specified */
  isCreatable?: boolean
  isLoading?: boolean
  /** Allows you to specify multiple values instead of just one */
  isMulti?: boolean
  isOptionSelected?: any
  isSearchable?: boolean
  isSortable?: boolean
  isValidNewOption?: (inputValue: string) => boolean
  menuIsOpen?: boolean
  menuPortalTarget?: HTMLElement | null
  menuPosition?: 'absolute' | 'fixed'
  noOptionsMessage?: (obj: { inputValue: string }) => string
  numberOnly?: boolean
  onChange?: (value: Option | Option[]) => void
  onCreateOption?: (inputValue: string, clearInput: () => void) => void
  onInputChange?: (val: string) => void
  onMenuClose?: () => void
  onMenuOpen?: () => void
  onMenuScrollToBottom?: () => void
  options: Option[] | OptionGroup[]
  placeholder?: LabelFunction | string
  showError?: boolean
  styles?: StylesConfig<Option>
  value?: Option | Option[]
}
