import type { AriaAttributes, ElementType, KeyboardEventHandler, MouseEvent } from 'react'
import type React from 'react'

type secondaryAction = {
  label: string
  onClick: (event: MouseEvent) => void
}

export type ButtonBaseProps = {
  'aria-controls'?: AriaAttributes['aria-controls']
  'aria-expanded'?: AriaAttributes['aria-expanded']
  'aria-haspopup'?: AriaAttributes['aria-haspopup']
  'aria-label'?: AriaAttributes['aria-label']
  'aria-pressed'?: AriaAttributes['aria-pressed']
  buttonId?: string
  buttonStyle?:
    | 'dashed'
    | 'destructive'
    | 'ghost'
    | 'link'
    | 'pill'
    | 'primary'
    | 'primary-ghost'
    | 'secondary'
  children?: React.ReactNode
  className?: string
  disabled?: boolean
  el?: 'anchor' | ElementType
  extraButtonProps?: Record<string, any>
  icon?: ['chevron' | 'edit' | 'plus' | 'x'] | React.ReactNode
  iconPosition?: 'left' | 'right'
  id?: string
  /**
   * Shows a loading spinner and hides content. Disables interactions.
   */
  loading?: boolean
  margin?: boolean
  newTab?: boolean
  onClick?: (event: MouseEvent) => void
  onKeyDown?: KeyboardEventHandler
  onMouseDown?: (event: MouseEvent) => void
  ref?: React.RefObject<HTMLAnchorElement | HTMLButtonElement | null>
  round?: boolean
  secondaryActions?: secondaryAction | secondaryAction[]
  /**
   * Applies selected/active styling (e.g., for popup triggers when popup is open)
   */
  selected?: boolean
  size?: 'large' | 'medium'
  /** A submenu trigger rendered alongside the main button using the shared split-button styles. */
  SubMenu?: React.ReactNode
  tooltip?: string
  type?: 'button' | 'submit'
  url?: string
}
