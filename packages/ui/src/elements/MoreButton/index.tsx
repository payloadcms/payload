'use client'

import type { ComponentProps } from 'react'

import type { Props as ButtonProps } from '../Button/types.js'

import { MoreIcon } from '../../icons/More/index.js'
import { Button } from '../Button/index.js'

export type MoreButtonProps = {
  /** Accessible name for the icon-only button. */
  'aria-label': string
} & Pick<
  ButtonProps,
  | 'aria-controls'
  | 'aria-expanded'
  | 'aria-haspopup'
  | 'aria-pressed'
  | 'buttonStyle'
  | 'className'
  | 'disabled'
  | 'id'
  | 'onClick'
  | 'onKeyDown'
  | 'onMouseDown'
  | 'ref'
  | 'selected'
  | 'size'
  | 'tooltip'
> &
  Pick<ComponentProps<'button'>, 'role' | 'tabIndex'>

/** An icon-only button for contextual actions. */
export function MoreButton({
  'aria-expanded': ariaExpanded,
  buttonStyle = 'ghost',
  role,
  selected,
  tabIndex,
  ...props
}: MoreButtonProps) {
  return (
    <Button
      {...props}
      aria-expanded={ariaExpanded}
      buttonStyle={buttonStyle}
      extraButtonProps={{ role, tabIndex }}
      icon={<MoreIcon />}
      margin={false}
      selected={selected ?? (ariaExpanded === true || ariaExpanded === 'true')}
      type="button"
    />
  )
}
