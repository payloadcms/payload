import type { StaticDescription, StaticLabel } from 'payload'
import type React from 'react'

import { type ChangeEvent } from 'react'

export type TextAreaInputProps = {
  readonly AfterInput?: React.ReactNode
  readonly BeforeInput?: React.ReactNode
  readonly className?: string
  readonly Description?: React.ReactNode
  readonly description?: StaticDescription
  readonly Error?: React.ReactNode
  /**
   * Overrides the textarea `id` and default label `htmlFor`. Defaults to 'field-' + path.
   * Use to avoid duplicate IDs when two inputs share a path.
   */
  readonly id?: string
  readonly inputRef?: React.RefObject<HTMLInputElement>
  readonly Label?: React.ReactNode
  readonly label?: StaticLabel
  readonly localized?: boolean
  readonly onChange?: (e: ChangeEvent<HTMLTextAreaElement>) => void
  readonly onKeyDown?: React.KeyboardEventHandler<HTMLInputElement>
  readonly path: string
  readonly placeholder?: string
  readonly readOnly?: boolean
  readonly required?: boolean
  readonly rows?: number
  readonly rtl?: boolean
  readonly showError?: boolean
  /**
   * Controls the height of the input. Defaults to `'large'`.
   */
  readonly size?: 'large' | 'medium'
  readonly style?: React.CSSProperties
  readonly value?: string
  readonly valueToRender?: string
}
